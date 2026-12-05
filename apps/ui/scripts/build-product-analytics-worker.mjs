import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const absolute = path => fileURLToPath(new URL(path, import.meta.url));
await build({
  entryPoints: [absolute("./product-analytics-staging.ts")],
  outfile: absolute("../.next/product-analytics-staging.cjs"),
  alias: { "server-only": absolute("../node_modules/next/dist/compiled/server-only/empty.js") },
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  logLevel: "info",
});
