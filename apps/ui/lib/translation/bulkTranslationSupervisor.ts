/** Chunk orchestration. Durable claims and publication are owned by SQL RPCs. */
export async function superviseBulkTranslation(input: {
  total: number;
  start: number;
  chunkSize: number;
  signal: AbortSignal;
  register: (start: number, count: number) => Promise<void>;
  activate: () => Promise<void>;
  work: () => Promise<void>;
  confirmDrained: () => Promise<boolean>;
  checkpoint: (offset: number) => Promise<void>;
}): Promise<number> {
  if (
    !Number.isSafeInteger(input.total) ||
    input.total < 0 ||
    !Number.isSafeInteger(input.start) ||
    input.start < 0 ||
    input.start > input.total ||
    !Number.isInteger(input.chunkSize) ||
    input.chunkSize < 1 ||
    input.chunkSize > 500
  )
    throw new Error("bulk_supervisor_arguments");
  let offset = input.start;
  while (offset < input.total) {
    if (input.signal.aborted) throw new Error("bulk_supervisor_stopped");
    const count = Math.min(input.chunkSize, input.total - offset);
    await input.register(offset, count);
    if (input.signal.aborted) throw new Error("bulk_supervisor_stopped");
    await input.activate();
    if (input.signal.aborted) throw new Error("bulk_supervisor_stopped");
    await input.work();
    if (input.signal.aborted || !(await input.confirmDrained()))
      throw new Error("bulk_supervisor_not_drained");
    offset += count;
    await input.checkpoint(offset);
  }
  return offset;
}
