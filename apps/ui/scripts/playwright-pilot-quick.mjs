import { spawnSync } from "node:child_process";

// These phases require different public flags. Run them sequentially so each
// gets a fresh Next process in this checkout and retains its own diagnostics.
const checks = [
  ["webkit", "test:onboarding:browser", "--grep", "returning from Settings switches away from a paused learning language"],
  ["chromium", "test:e2e:pilot", "ux-pass-integration.spec.ts"],
];
const args = process.argv.slice(2);
if (args.some(arg => arg !== "--list")) {
  throw new Error("Usage: npm run test:pilot:quick [-- --list]");
}

const env = { ...process.env };
delete env.PLAYWRIGHT_BASE_URL;
delete env.PLAYWRIGHT_OPTIMIZED;
delete env.PLAYWRIGHT_RUNTIME_CATALOGS;
env.NEXT_PUBLIC_SUPABASE_URL = "http://localhost:54321";
env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "test-anon";
env.SUPABASE_SECRET_KEY = env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role";
env.TRAINING_RELIABILITY_DEV_LOGIN = "false";

for (const [browser, script, ...filters] of checks) {
  const result = spawnSync("npm", [
    "run", script, "--", ...filters, `--output=test-results/quick-${browser}`, ...args,
  ], { env, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exitCode = 1;
  if (result.signal) break;
}
