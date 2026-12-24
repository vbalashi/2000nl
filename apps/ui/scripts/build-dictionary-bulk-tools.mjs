import { build } from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
await build({
  entryPoints: [
    path.join(root, "scripts/dictionary-bulk-worker.ts"),
    path.join(root, "scripts/dictionary-bulk-register.ts"),
    path.join(root, "scripts/dictionary-bulk-control.ts"),
    path.join(root, "scripts/dictionary-bulk-supervisor.ts"),
  ],
  outdir: path.join(root, ".next"),
  entryNames: "[name]",
  outExtension: { ".js": ".cjs" },
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  logLevel: "info",
});
