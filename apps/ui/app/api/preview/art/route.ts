import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { readPreview } from "@/lib/previewServer";

export const dynamic = "force-dynamic";

const pngSignature = Buffer.from("89504e470d0a1a0a", "hex");

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const directory = process.env.WORD_MAP_ART_DIR;
  const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
  if (directory && params.size === 2) {
    const preview = await readPreview(params.get("slug"), params.get("v"));
    if (preview) {
      const file = join(directory, preview.key + ".png");
      const info = await stat(file).catch(() => null);
      const png = info?.isFile() && info.size <= 2 * 1024 * 1024
        ? await readFile(file).catch(() => null) : null;
      if (png?.subarray(0, 8).equals(pngSignature)) {
        return new Response(new Uint8Array(png), { headers: { ...headers, "Content-Type": "image/png" } });
      }
    }
  }
  return new Response(null, { status: 404, headers });
}
