import { mkdtempSync, rmSync, writeFileSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import checkCompletion from './check-completion.cjs';

const workflow = readFileSync(new URL('../../.github/workflows/checks.yml', import.meta.url), 'utf8');
const sha = 'a'.repeat(40);
for (const profile of ['full', 'article-pair-spacing', 'release']) {
  for (const [gate, jobs] of Object.entries({
    browser: ['browser_webkit', 'browser_pilot', 'browser_core_1', 'browser_core_2', 'browser_core_3', 'browser_assistant'],
    application: ['application_checks', 'ui_1', 'ui_2'],
  })) {
    test(`${gate} requires complete ${profile} results from this attempt`, () => {
      assert.ok(workflow.includes(`  ${gate}:\n    needs: [profile, ${jobs.join(', ')}]\n    if: always()`));
      const needs = {profile: {result: 'success', outputs: {name: profile}}};
      for (const [i, id] of jobs.entries()) {
        const run = !i || profile === 'full' || (gate === 'application' && profile === 'release');
        needs[id] = run
          ? {result: 'success', outputs: {receipt: `${id}/${profile}/${sha}/2`}}
          : {result: 'skipped', outputs: {}};
      }
      checkCompletion(gate, needs, sha, '2');
      for (const id of Object.keys(needs)) {
        const missing = {...needs};
        delete missing[id];
        assert.throws(() => checkCompletion(gate, missing, sha, '2'));
        for (const result of ['failure', 'cancelled', 'skipped', 'success', null]) {
          if (needs[id].result === result) continue;
          const bad = {...needs, [id]: {...needs[id], result}};
          assert.throws(() => checkCompletion(gate, bad, sha, '2'));
        }
        if (needs[id].result === 'success') {
          const empty = {...needs, [id]: {result: 'success', outputs: {}}};
          assert.throws(() => checkCompletion(gate, empty, sha, '2'));
        }
      }
      assert.throws(() => checkCompletion(gate, needs, 'b'.repeat(40), '2'));
      assert.throws(() => checkCompletion(gate, needs, sha, '3'));
    });
  }
}

test('a failed onboarding run preserves diagnostics and still runs the other phases', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'browser-test-'));
  t.after(() => rmSync(cwd, {force: true, recursive: true}));
  for (const name of ['npm', 'npx']) {
    writeFileSync(join(cwd, name), '#!/bin/sh\nmkdir -p test-results\ntouch test-results/trace.zip\nexit 1\n', {mode: 0o755});
  }
  const run = spawnSync('bash', [fileURLToPath(new URL('./browser-lane.sh', import.meta.url))], {
    cwd, env: {...process.env, PATH: cwd + ':' + process.env.PATH, CHECK_PROFILE: 'full', GITHUB_JOB: 'browser_webkit'},
  });
  assert.equal(run.status, 1);
  assert.deepEqual(readdirSync(join(cwd, 'browser-diagnostics')).sort(), ['onboarding', 'received', 'settings', 'training']);
});

test('all profiles dispatch the expected suites, flags and shards', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'browser-plan-'));
  t.after(() => rmSync(cwd, {force: true, recursive: true}));
  for (const name of ['npm', 'npx']) {
    writeFileSync(join(cwd, name), `#!/bin/sh
case "$*" in
  *article-pair-spacing*)
    test -n "$ARTICLE_PAIR_SPACING_PATH" &&
      test "$ARTICLE_PAIR_SPACING_PATH" = "$PLAYWRIGHT_ARTICLE_PAIR_SPACING_FILE" &&
      test "$PLAYWRIGHT_OPTIMIZED" = true || exit 1 ;;
esac
echo "$*" >> calls
`, {mode: 0o755});
  }
  function dispatch(profile, job, expected = 0) {
    const run = spawnSync('bash', [fileURLToPath(new URL('./browser-lane.sh', import.meta.url))], {
      cwd, env: {...process.env, PATH: cwd + ':' + process.env.PATH, CHECK_PROFILE: profile, GITHUB_JOB: job},
    });
    assert.equal(run.status, expected);
  }
  for (const job of ['browser_webkit', 'browser_pilot', 'browser_core_1', 'browser_core_2', 'browser_core_3', 'browser_assistant']) {
    dispatch('full', job);
  }
  dispatch('release', 'browser_webkit');
  dispatch('article-pair-spacing', 'browser_webkit');
  dispatch('unknown', 'browser_webkit', 1);
  dispatch('release', 'browser_core_1', 1);
  const settings = 'returning from Settings switches away from a paused learning language';
  const spacing = 'playwright test playwright/tests/article-pair-spacing.spec.ts --workers=1';
  assert.deepEqual(readFileSync(join(cwd, 'calls'), 'utf8').trim().split('\n'), [
    `run test:onboarding:browser -- --grep ${settings}`,
    `run test:onboarding:browser -- --grep-invert ${settings}`, 'run test:e2e:training-reliability', 'run test:e2e:received-groups',
    'run test:e2e:pilot -- --grep-invert ^(?!.*ux-pass-integration[.]spec[.]ts)',
    'run test:e2e:pilot -- --grep-invert ux-pass-integration[.]spec[.]ts', 'run test:e2e:i18n', spacing,
    'run test:e2e:default -- --shard=1/3', 'run test:e2e:default -- --shard=2/3',
    'run test:e2e:default -- --shard=3/3', 'run test:assistant:browser', 'run test:e2e:latency',
    'playwright test playwright/tests/release-updates.spec.ts', spacing,
  ]);
});
