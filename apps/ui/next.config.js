const { version: baseVersion } = require("./package.json");
const rolloutProfiles = require("./config/rollout-profiles.json");

const envNonEmpty = (value) => {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

const buildTimestamp =
  envNonEmpty(process.env.NEXT_PUBLIC_BUILD_TIMESTAMP) ??
  new Date().toISOString();
const commitHash =
  envNonEmpty(process.env.NEXT_PUBLIC_APP_COMMIT) ??
  envNonEmpty(process.env.GIT_COMMIT) ??
  envNonEmpty(process.env.VERCEL_GIT_COMMIT_SHA) ??
  "dev";

// Version is derived from git tags by deploy pipeline (e.g. 0.16.3).
// For local dev, fall back to package.json version.
const appVersion =
  envNonEmpty(process.env.NEXT_PUBLIC_APP_VERSION) ??
  envNonEmpty(process.env.APP_VERSION) ??
  baseVersion;

// Keep server-wide audio defaults available to the client UI.
// This is not sensitive, and avoids the UI hard-defaulting to "free" when the
// server is configured with `AUDIO_QUALITY_DEFAULT=premium`.
const audioQualityDefault =
  envNonEmpty(process.env.NEXT_PUBLIC_AUDIO_QUALITY_DEFAULT) ??
  envNonEmpty(process.env.AUDIO_QUALITY_DEFAULT) ??
  "free";

const rolloutProfileName =
  envNonEmpty(process.env.APP_ROLLOUT_PROFILE) ?? "pilot";
const rolloutProfile = rolloutProfiles[rolloutProfileName];

if (!rolloutProfile) {
  throw new Error(
    `Unknown APP_ROLLOUT_PROFILE "${rolloutProfileName}". Expected one of: ${Object.keys(
      rolloutProfiles,
    ).join(", ")}.`,
  );
}

const rolloutEnv = Object.fromEntries(
  Object.entries(rolloutProfile).map(([name, enabled]) => [
    name,
    enabled ? "true" : "false",
  ]),
);
// Sentence exercises are a separate launch gate. Keep them dark by default,
// while allowing an explicit deployment/local-QA opt-in without changing the
// baseline pilot profile used for ordinary Training and idioms.
rolloutEnv.PLATFORM_V2_TRANSLATION_EXERCISES_ENABLED =
  envNonEmpty(process.env.PLATFORM_V2_TRANSLATION_EXERCISES_ENABLED) ?? "false";
/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Keep the mobile navigation unobstructed in local QA previews.
  ...(process.env.QA_SOURCE_MODE === "preview" ? { devIndicators: false } : {}),
  images: { localPatterns: [{ pathname: "/api/preview/art" }] },
  async rewrites() { return [{source:'/admin/reports',destination:'/admin/reports/index.html'}]; },
  async headers() { return [{source:'/admin/reports/:path*',headers:[
    {key:'Cache-Control',value:'private, no-store, max-age=0'},
    {key:'X-Content-Type-Options',value:'nosniff'},
    {key:'X-Frame-Options',value:'DENY'},
    {key:'Referrer-Policy',value:'no-referrer'},
    {key:'Content-Security-Policy',value:"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'"}
  ]}]; },
  // Local preview wrappers use a dedicated cache directory so a concurrent
  // production build cannot overwrite chunks served by `next dev`.
  distDir: envNonEmpty(process.env.NEXT_DIST_DIR) ?? ".next",
  // Enables a minimal production bundle for Docker images:
  // `next build` will create `.next/standalone` with only needed deps.
  output: "standalone",
  env: {
    NEXT_PUBLIC_APP_VERSION: appVersion,
    NEXT_PUBLIC_RUNTIME_CONFIG_REQUIRED: process.env.NEXT_PUBLIC_RUNTIME_CONFIG_REQUIRED ?? "false",
    NEXT_PUBLIC_APP_COMMIT: commitHash,
    NEXT_PUBLIC_BUILD_TIMESTAMP: buildTimestamp,
    NEXT_PUBLIC_AUDIO_QUALITY_DEFAULT: audioQualityDefault,
    NEXT_PUBLIC_APP_ROLLOUT_PROFILE: rolloutProfileName,
    ...rolloutEnv,
  },
};

module.exports = nextConfig;
