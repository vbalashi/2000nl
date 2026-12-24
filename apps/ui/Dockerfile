FROM node:22-bookworm-slim AS deps
WORKDIR /workspace/apps/ui

# Install deps (cached layer)
COPY apps/ui/package.json apps/ui/package-lock.json ./
RUN npm ci

FROM node:22-bookworm-slim AS builder
WORKDIR /workspace/apps/ui
ENV NEXT_TELEMETRY_DISABLED=1

# Next.js inlines NEXT_PUBLIC_* at build time; provide via build args.
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY
# Public installation metadata only; private prompts and credentials stay runtime-only.
ARG NEXT_PUBLIC_DICTIONARY_SOURCE_PROFILE={}
ARG NEXT_PUBLIC_RUNTIME_CONFIG_REQUIRED=false
ARG AUDIO_QUALITY_DEFAULT
ARG NEXT_PUBLIC_APP_VERSION
ARG NEXT_PUBLIC_APP_COMMIT
ARG NEXT_PUBLIC_BUILD_TIMESTAMP
ARG APP_ROLLOUT_PROFILE
ARG PLATFORM_V2_TRANSLATION_EXERCISES_ENABLED=false
ARG NEXT_PUBLIC_COLLECTION_SHARING_ENABLED=false
ARG NEXT_PUBLIC_LABEL_SHARING_ENABLED=false
ENV NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL
ENV NEXT_PUBLIC_SUPABASE_ANON_KEY=$NEXT_PUBLIC_SUPABASE_ANON_KEY
ENV NEXT_PUBLIC_DICTIONARY_SOURCE_PROFILE=$NEXT_PUBLIC_DICTIONARY_SOURCE_PROFILE
ENV NEXT_PUBLIC_RUNTIME_CONFIG_REQUIRED=$NEXT_PUBLIC_RUNTIME_CONFIG_REQUIRED
ENV AUDIO_QUALITY_DEFAULT=$AUDIO_QUALITY_DEFAULT
ENV NEXT_PUBLIC_APP_VERSION=$NEXT_PUBLIC_APP_VERSION
ENV NEXT_PUBLIC_APP_COMMIT=$NEXT_PUBLIC_APP_COMMIT
ENV NEXT_PUBLIC_BUILD_TIMESTAMP=$NEXT_PUBLIC_BUILD_TIMESTAMP
ENV APP_ROLLOUT_PROFILE=$APP_ROLLOUT_PROFILE
ENV PLATFORM_V2_TRANSLATION_EXERCISES_ENABLED=$PLATFORM_V2_TRANSLATION_EXERCISES_ENABLED
ENV NEXT_PUBLIC_COLLECTION_SHARING_ENABLED=$NEXT_PUBLIC_COLLECTION_SHARING_ENABLED
ENV NEXT_PUBLIC_LABEL_SHARING_ENABLED=$NEXT_PUBLIC_LABEL_SHARING_ENABLED

COPY --from=deps /workspace/apps/ui/node_modules ./node_modules
COPY apps/ui/ ./
COPY packages/shared/ /workspace/packages/shared/
RUN npm run build && npm run build:translation-worker && npm run build:dictionary-bulk-tools && npm run build:product-analytics-worker

# Production image: Next standalone output
FROM node:22-bookworm-slim AS runner
WORKDIR /app

# The same immutable image can run a one-shot, offline dictionary refresh.
# Keep the loader outside the web root. No data or credentials are bundled.
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 python3-psycopg2 python3-jsonschema util-linux \
    && rm -rf /var/lib/apt/lists/*
COPY packages/ingestion/src/importer/*.py /dictionary-ingestion/packages/ingestion/src/importer/
COPY packages/shared/dictionary-source/defaults.json /dictionary-ingestion/packages/shared/dictionary-source/
COPY packages/shared/schemas/nl/note.schema.json /dictionary-ingestion/packages/shared/schemas/nl/
RUN PYTHONPATH=/dictionary-ingestion/packages/ingestion/src python3 -B -c \
    "from importer.source_import import import_source_manifest; from importer.source_manifest import _load_schema_validator; _load_schema_validator()"

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

# Optional at runtime (most client usage is inlined at build).
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY
# Public installation metadata only; private prompts and credentials stay runtime-only.
ARG NEXT_PUBLIC_DICTIONARY_SOURCE_PROFILE={}
ARG NEXT_PUBLIC_RUNTIME_CONFIG_REQUIRED=false
ARG AUDIO_QUALITY_DEFAULT
ARG NEXT_PUBLIC_APP_VERSION
ARG NEXT_PUBLIC_APP_COMMIT
ARG NEXT_PUBLIC_BUILD_TIMESTAMP
ARG APP_ROLLOUT_PROFILE
ARG PLATFORM_V2_TRANSLATION_EXERCISES_ENABLED=false
ARG NEXT_PUBLIC_COLLECTION_SHARING_ENABLED=false
ENV NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL
ENV NEXT_PUBLIC_SUPABASE_ANON_KEY=$NEXT_PUBLIC_SUPABASE_ANON_KEY
ENV NEXT_PUBLIC_DICTIONARY_SOURCE_PROFILE=$NEXT_PUBLIC_DICTIONARY_SOURCE_PROFILE
ENV NEXT_PUBLIC_RUNTIME_CONFIG_REQUIRED=$NEXT_PUBLIC_RUNTIME_CONFIG_REQUIRED
ENV AUDIO_QUALITY_DEFAULT=$AUDIO_QUALITY_DEFAULT
ENV NEXT_PUBLIC_APP_VERSION=$NEXT_PUBLIC_APP_VERSION
ENV NEXT_PUBLIC_APP_COMMIT=$NEXT_PUBLIC_APP_COMMIT
ENV NEXT_PUBLIC_BUILD_TIMESTAMP=$NEXT_PUBLIC_BUILD_TIMESTAMP
ENV APP_ROLLOUT_PROFILE=$APP_ROLLOUT_PROFILE
ENV PLATFORM_V2_TRANSLATION_EXERCISES_ENABLED=$PLATFORM_V2_TRANSLATION_EXERCISES_ENABLED
ENV NEXT_PUBLIC_COLLECTION_SHARING_ENABLED=$NEXT_PUBLIC_COLLECTION_SHARING_ENABLED

COPY --from=builder /workspace/apps/ui/public ./public
COPY --from=builder /workspace/apps/ui/.next/standalone ./
COPY --from=builder /workspace/apps/ui/.next/static ./.next/static
COPY --from=builder /workspace/apps/ui/.next/dictionary-translation-worker.cjs ./dictionary-translation-worker.cjs
COPY --from=builder /workspace/apps/ui/.next/dictionary-bulk-worker.cjs ./dictionary-bulk-worker.cjs
COPY --from=builder /workspace/apps/ui/.next/dictionary-bulk-register.cjs ./dictionary-bulk-register.cjs
COPY --from=builder /workspace/apps/ui/.next/dictionary-bulk-control.cjs ./dictionary-bulk-control.cjs
COPY --from=builder /workspace/apps/ui/.next/dictionary-bulk-supervisor.cjs ./dictionary-bulk-supervisor.cjs
COPY --from=builder /workspace/apps/ui/.next/product-analytics-staging.cjs ./scripts/product-analytics-staging.cjs
COPY --from=builder /workspace/apps/ui/scripts/posthog-staging-smoke.mjs ./scripts/posthog-staging-smoke.mjs
# Translation prompts use dynamic runtime filenames and are not discovered by
# Next's standalone file tracer. Keep them beside the server bundle explicitly.
# Inject TRANSLATION_PROMPTS_JSON or mount TRANSLATION_PROMPTS_DIR at runtime.
RUN mkdir -p /app/lib/translation/prompts

ENV PORT=3000
ENV HOSTNAME=0.0.0.0
EXPOSE 3000

CMD ["node", "server.js"]
