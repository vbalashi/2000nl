import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {chmodSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';

const selector = fileURLToPath(new URL('./browser-profile.mjs', import.meta.url));
const spacingPath = 'apps/ui/config/article-pair-spacing.json';
const spacingSpec = 'apps/ui/playwright/tests/article-pair-spacing.spec.ts';
const defaults = '{"balanced":4,"airy":6}\n';

function repository(t) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'browser-profile-'));
  t.after(() => rmSync(cwd, {force: true, recursive: true}));
  const git = (...args) => execFileSync('git', args, {cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim();
  git('init', '--quiet', '--template=');
  git('config', 'user.name', 'Browser profile test');
  git('config', 'user.email', 'browser-profile@example.invalid');
  git('config', 'core.fileMode', 'true');
  git('config', 'diff.renames', 'true');

  const file = (name) => path.join(cwd, name);
  function write(name, contents) {
    mkdirSync(path.dirname(file(name)), {recursive: true});
    writeFileSync(file(name), contents);
  }
  function commit() {
    git('add', '--all');
    git('commit', '--quiet', '-m', 'Profile test fixture');
    return git('rev-parse', 'HEAD');
  }
  function profile(base, head) {
    return execFileSync(process.execPath, [selector, base, head], {cwd, encoding: 'utf8'}).trim();
  }
  return {git, file, write, commit, profile};
}

function spacingBase(repo) {
  repo.write(spacingPath, defaults);
  repo.write(spacingSpec, '// Trusted browser spec\n');
  return repo.commit();
}

test('the isolated bundled numeric adjustment uses the spacing profile', (t) => {
  const repo = repository(t);
  const base = spacingBase(repo);
  repo.write(spacingPath, '{"airy":16,"balanced":0}\n');
  const head = repo.commit();
  repo.write('README.md', 'This uncommitted change is not part of the diff.');
  assert.equal(repo.profile(base, head), 'article-pair-spacing');
});

test('the pull request merge is compared with its trusted base tree', (t) => {
  const repo = repository(t);
  const fork = spacingBase(repo);
  repo.git('checkout', '--quiet', '-b', 'proposal');
  repo.write(spacingPath, '{"balanced":5,"airy":6}\n');
  const proposed = repo.commit();
  repo.git('checkout', '--quiet', '-b', 'trusted-base', fork);
  repo.write('README.md', 'Only the base changed this file.');
  const base = repo.commit();
  repo.git('merge', '--quiet', '--no-ff', '--no-edit', proposed);
  assert.equal(repo.profile(base, repo.git('rev-parse', 'HEAD')), 'article-pair-spacing');
  assert.equal(repo.profile(base, proposed), 'full');
});

test('invalid spacing, reformats and invalid history use the full profile', (t) => {
  const repo = repository(t);
  const base = spacingBase(repo);
  const rejected = [
    '{broken',
    '{"balanced":5,"airy":"6"}',
    '{"balanced":true,"airy":6}',
    '{"balanced":5.5,"airy":6}',
    '{"balanced":-1,"airy":6}',
    '{"balanced":5,"airy":17}',
    '{"balanced":5,"airy":1e999}',
    '{"balanced":5}',
    '{"balanced":5,"airy":6,"third":7}',
    '{"balanced":4,"balanced":5,"airy":6}',
    ' [{"balanced":5,"airy":6}] ',
    '{ "airy": 6, "balanced": 4 }',
  ];
  for (const candidate of rejected) {
    repo.write(spacingPath, candidate);
    const head = repo.commit();
    assert.equal(repo.profile(base, head), 'full', candidate);
  }
  repo.write(spacingPath, '{"balanced":5,"airy":6}\n');
  const valid = repo.commit();
  assert.equal(repo.profile(base, base), 'full');
  assert.equal(repo.profile(valid, base), 'full');
  assert.equal(repo.profile('main', valid), 'full');
  assert.equal(repo.profile('9'.repeat(40), valid), 'full');
  assert.equal(repo.profile(valid, '0'.repeat(40)), 'full');
});

test('adding or moving the config or changing its type or mode uses the full profile', (t) => {
  const repo = repository(t);
  repo.write(spacingSpec, '// Trusted browser spec\n');
  const baseWithoutConfig = repo.commit();
  const base = spacingBase(repo);
  assert.equal(repo.profile(baseWithoutConfig, base), 'full');
  rmSync(repo.file(spacingPath));
  assert.equal(repo.profile(base, repo.commit()), 'full');
  repo.write(spacingPath, defaults);
  renameSync(repo.file(spacingPath), repo.file(`${spacingPath}.next`));
  assert.equal(repo.profile(base, repo.commit()), 'full');

  repo.git('reset', '--quiet', '--hard', base);
  repo.write(spacingPath, '{"balanced":5,"airy":6}\n');
  chmodSync(repo.file(spacingPath), 0o755);
  assert.equal(repo.profile(base, repo.commit()), 'full');
  repo.git('reset', '--quiet', '--hard', base);
  rmSync(repo.file(spacingPath));
  symlinkSync('elsewhere.json', repo.file(spacingPath));
  assert.equal(repo.profile(base, repo.commit()), 'full');
});

test('new checks and mixed diffs use the full profile', (t) => {
  const repo = repository(t);
  repo.write(spacingPath, defaults);
  const baseWithoutChecks = repo.commit();
  repo.write(spacingPath, '{"balanced":5,"airy":6}\n');
  assert.equal(repo.profile(baseWithoutChecks, repo.commit()), 'full', 'missing trusted spec');
  repo.write(spacingSpec, '// New browser spec\n');
  const base = repo.commit();
  assert.equal(repo.profile(baseWithoutChecks, base), 'full', 'new browser spec');

  for (const additionalPath of [
    'apps/ui/components/practice/ui/cardSpacing.ts',
    'apps/ui/lib/releases/appRelease.ts',
    spacingSpec,
    'apps/ui/config/article-pair-spacing.json\nother',
    '.github/workflows/checks.yml',
    'scripts/ci/browser-profile.mjs',
  ]) {
    repo.git('reset', '--quiet', '--hard', base);
    repo.write(spacingPath, '{"balanced":5,"airy":7}\n');
    repo.write(additionalPath, '// Additional change\n');
    assert.equal(repo.profile(base, repo.commit()), 'full', additionalPath);
  }
});

test('an invalid trusted config can only be repaired through the full profile', (t) => {
  const repo = repository(t);
  repo.write(spacingPath, '{"balanced":-1,"airy":6}\n');
  repo.write(spacingSpec, '// Trusted browser spec\n');
  const base = repo.commit();
  repo.write(spacingPath, defaults);
  assert.equal(repo.profile(base, repo.commit()), 'full');
});

test('the existing release allowlist still excludes shared or ambiguous paths', (t) => {
  const repo = repository(t);
  const base = spacingBase(repo);
  repo.write('apps/ui/lib/releases/appRelease.ts', '// Release helper\n');
  repo.write('apps/ui/components/releases/ReleaseUpdates.tsx', '// Release UI\n');
  const release = repo.commit();
  assert.equal(repo.profile(base, release), 'release');
  for (const file of [
    'db/migrations/release_notes.sql',
    'apps/ui/package-lock.json',
    'apps/ui/components/navigation/AppFrame.tsx',
    'apps/ui/lib/releases/nested/file.ts',
    'apps/ui/lib/releases/a.ts\npackage.json',
  ]) {
    repo.git('reset', '--quiet', '--hard', release);
    repo.write(file, '// Additional change\n');
    assert.equal(repo.profile(base, repo.commit()), 'full', file);
  }
});

test('database and importer skips are limited to confirmed spacing pull requests', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/checks.yml', import.meta.url), 'utf8');
  for (const [job, suite] of [
    ['database', 'npm run test:database'],
    ['importer', 'python -m pytest packages/ingestion/tests'],
  ]) {
    const jobSource = workflow.match(new RegExp(`^  ${job}:\\n((?: {4}[^\\n]*\\n)+)`, 'm'))?.[1];
    assert.ok(jobSource, `Missing ${job} job`);
    const condition = jobSource.match(/^    if: \$\{\{ (.+) \}\}$/m)?.[1];
    assert.equal(condition, "!cancelled() && (github.event_name != 'pull_request' || needs.profile.result != 'success' || needs.profile.outputs.name != 'article-pair-spacing')");
    assert.ok(jobSource.includes(`run: ${suite}`), `Missing ${job} suite`);
  }
});
