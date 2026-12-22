import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { isPublishedTrainingScene, TRAINING_SCENE_ASSET } from "@/lib/platform/trainingScenes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const contentTypes: Record<string, string> = {
  webp: "image/webp",
  jpg: "image/jpeg",
  png: "image/png",
};

export async function GET(_request: Request, { params }: { params: Promise<{ asset: string }> }) {
  const { asset } = await params;
  const extension = TRAINING_SCENE_ASSET.exec(asset)?.[1];
  const manifestPath = process.env.TRAINING_SCENES_MANIFEST;
  if (extension && manifestPath && await isPublishedTrainingScene(asset)) {
    try {
      const bytes = await readFile(join(dirname(manifestPath), asset));
      return new Response(new Uint8Array(bytes), {
        headers: {
          "Content-Type": contentTypes[extension],
          "Cache-Control": "public, max-age=31536000, immutable",
          "X-Content-Type-Options": "nosniff",
        },
      });
    } catch {
      // A lookup can race the removal of an asset. The card falls back to text.
    }
  }
  return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
}
