import { constants } from "node:fs";
import { lstat, open, realpath, rename, unlink } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

type Binding = {
  run: string;
  manifest: string;
  total: number;
  chunkSize: number;
};
function validOffset(offset: unknown, b: Binding): offset is number {
  return (
    Number.isSafeInteger(offset) &&
    Number(offset) >= 0 &&
    Number(offset) <= b.total &&
    (Number(offset) === b.total || Number(offset) % b.chunkSize === 0)
  );
}
export async function assertCheckpointDirectory(directory: string) {
  if (
    !path.isAbsolute(directory) ||
    path.resolve(directory) !== directory ||
    (await realpath(directory)) !== directory
  )
    throw Error("bulk_checkpoint_directory");
  const st = await lstat(directory);
  if (
    !st.isDirectory() ||
    st.isSymbolicLink() ||
    st.uid !== process.getuid?.() ||
    (st.mode & 0o077) !== 0
  )
    throw Error("bulk_checkpoint_directory");
}
export async function readBulkCheckpoint(
  file: string,
  binding: Binding,
): Promise<number> {
  await assertCheckpointDirectory(path.dirname(file));
  let handle;
  try {
    handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw error;
  }
  try {
    const st = await handle.stat();
    if (
      !st.isFile() ||
      st.uid !== process.getuid?.() ||
      st.nlink !== 1 ||
      (st.mode & 0o077) !== 0 ||
      st.size > 4096
    )
      throw Error("bulk_checkpoint_file");
    const value = JSON.parse(await handle.readFile("utf8"));
    if (
      value.format !== "dictionary-bulk-checkpoint-v1" ||
      value.run !== binding.run ||
      value.manifest !== binding.manifest ||
      value.total !== binding.total ||
      value.chunkSize !== binding.chunkSize ||
      !validOffset(value.offset, binding)
    )
      throw Error("bulk_checkpoint_binding");
    return value.offset;
  } finally {
    await handle.close();
  }
}
export async function writeBulkCheckpoint(
  file: string,
  binding: Binding,
  offset: number,
) {
  if (!validOffset(offset, binding)) throw Error("bulk_checkpoint_offset");
  const directory = path.dirname(file);
  await assertCheckpointDirectory(directory);
  // Refuse to replace an unexpected existing file even inside the protected dir.
  const previous = await readBulkCheckpoint(file, binding);
  if (offset < previous) throw Error("bulk_checkpoint_regression");
  const temporary = path.join(directory, `.bulk-${randomUUID()}.tmp`);
  const h = await open(
    temporary,
    constants.O_WRONLY |
      constants.O_CREAT |
      constants.O_EXCL |
      constants.O_NOFOLLOW,
    0o600,
  );
  try {
    await h.writeFile(
      JSON.stringify({
        format: "dictionary-bulk-checkpoint-v1",
        ...binding,
        offset,
      }) + "\n",
    );
    await h.sync();
  } catch (error) {
    await h.close();
    await unlink(temporary);
    throw error;
  }
  await h.close();
  try {
    await rename(temporary, file);
    const d = await open(directory, constants.O_RDONLY);
    try {
      await d.sync();
    } finally {
      await d.close();
    }
  } catch (error) {
    await unlink(temporary).catch(() => {});
    throw error;
  }
}
