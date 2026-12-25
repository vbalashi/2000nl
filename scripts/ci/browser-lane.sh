#!/usr/bin/env bash
# Run from apps/ui. Playwright clears test-results at every invocation.
set -euo pipefail
failed=0
phase() {
  local name=$1
  shift
  echo "::group::$name"
  if ! "$@"; then
    failed=1
    echo "::error::$name failed"
    if [[ -d test-results ]]; then
      mkdir -p browser-diagnostics
      mv test-results "browser-diagnostics/$name"
    fi
  fi
  echo "::endgroup::"
}

# Invoked through phase to preserve diagnostics.
# shellcheck disable=SC2329
spacing() (
  set -e
  spacing_dir=$(mktemp -d) || exit 1
  trap 'rm -rf -- "$spacing_dir"' EXIT
  export ARTICLE_PAIR_SPACING_PATH="$spacing_dir/spacing.json"
  export PLAYWRIGHT_ARTICLE_PAIR_SPACING_FILE="$ARTICLE_PAIR_SPACING_PATH"
  # Fast Refresh can change a document that the publication test holds open.
  PLAYWRIGHT_OPTIMIZED=true npx playwright test playwright/tests/article-pair-spacing.spec.ts --workers=1
)

case "$CHECK_PROFILE/$GITHUB_JOB" in
  release/browser_webkit)
    phase release npx playwright test playwright/tests/release-updates.spec.ts ;;
  article-pair-spacing/browser_webkit)
    phase spacing spacing ;;
  full/browser_webkit)
    settings='returning from Settings switches away from a paused learning language'
    phase settings npm run test:onboarding:browser -- --grep "$settings"
    phase onboarding npm run test:onboarding:browser -- --grep-invert "$settings"
    phase training npm run test:e2e:training-reliability
    phase received npm run test:e2e:received-groups ;;
  full/browser_pilot)
    ux='ux-pass-integration[.]spec[.]ts'
    # Keep the original @pilot grep. Complement the same title predicate
    # in both runs, including tests whose title mentions another file.
    phase ux npm run test:e2e:pilot -- --grep-invert "^(?!.*$ux)"
    phase pilot npm run test:e2e:pilot -- --grep-invert "$ux"
    phase i18n npm run test:e2e:i18n
    phase spacing spacing ;;
  full/browser_assistant)
    phase assistant npm run test:assistant:browser
    phase latency npm run test:e2e:latency ;;
  full/browser_core_1) phase core npm run test:e2e:default -- --shard=1/3 ;;
  full/browser_core_2) phase core npm run test:e2e:default -- --shard=2/3 ;;
  full/browser_core_3) phase core npm run test:e2e:default -- --shard=3/3 ;;
  *) echo "Unexpected browser job or profile" >&2; exit 1 ;;
esac
exit "$failed"
