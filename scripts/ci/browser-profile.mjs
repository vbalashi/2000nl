import {execFileSync} from 'node:child_process';

const releasePaths = [
  /^apps\/ui\/lib\/releases\/[A-Za-z0-9_.-]+\.(?:ts|tsx)$/,
  /^apps\/ui\/components\/releases\/[A-Za-z0-9_.-]+\.(?:ts|tsx|css)$/,
  /^apps\/ui\/app\/api\/app-release\/route\.ts$/,
  /^apps\/ui\/app\/updates\/page\.tsx$/,
  /^apps\/ui\/tests\/(?:releaseCatalogServer|releaseUpdatesUi|useAppRelease|appRelease)\.test\.(?:ts|tsx)$/,
  /^apps\/ui\/tests\/api\/appReleaseRoute\.test\.ts$/,
  /^apps\/ui\/playwright\/tests\/release-updates\.spec\.ts$/,
];

const spacingPath = 'apps/ui/config/article-pair-spacing.json';
const spacingSpec = 'apps/ui/playwright/tests/article-pair-spacing.spec.ts';
const commitId = /^[a-f0-9]{40}$/;
const rawChange = /^:([0-7]{6}) ([0-7]{6}) ([a-f0-9]{40}) ([a-f0-9]{40}) ([ADMT])$/;

function git(args, options) {
  return execFileSync('git', args, options);
}

function decodeUtf8(bytes) {
  const text = bytes.toString('utf8');
  if (!Buffer.from(text).equals(bytes)) throw new Error('Invalid UTF-8');
  return text;
}

function gitChanges(base, head) {
  if (!commitId.test(base ?? '') || !commitId.test(head ?? '')) {
    throw new Error('Exact commits required');
  }
  git(['merge-base', '--is-ancestor', base, head], {stdio: 'ignore'});
  const diff = decodeUtf8(git([
    'diff', '--raw', '--abbrev=40', '--no-color', '--no-renames', '--no-ext-diff',
    '--no-relative', '--ignore-submodules=none', '-z', base, head, '--',
  ], {maxBuffer: 8 * 1024 * 1024}));
  if (!diff.endsWith('\0')) throw new Error('Invalid or empty diff');

  const fields = diff.slice(0, -1).split('\0');
  if (fields.length % 2 !== 0) throw new Error('Incomplete diff record');
  const changes = [];
  for (let i = 0; i < fields.length; i += 2) {
    const metadata = rawChange.exec(fields[i]);
    const file = fields[i + 1];
    if (!metadata || !file) throw new Error('Unexpected diff record');
    const [, oldMode, newMode, oldBlob, newBlob, status] = metadata;
    changes.push({oldMode, newMode, oldBlob, newBlob, status, file});
  }
  return changes;
}

function readSpacing(blob) {
  const source = decodeUtf8(git(['cat-file', 'blob', blob], {maxBuffer: 4096}));
  const spacing = JSON.parse(source);
  if (!spacing || typeof spacing !== 'object' || Array.isArray(spacing)) {
    throw new Error('Spacing must be a JSON object');
  }

  const isSpacing = (value) => Number.isInteger(value) && value >= 0 && value <= 16;
  // The two required numeric keys account for all four quotes. JSON.parse alone
  // would also accept duplicate keys and keep only their last value.
  if (!isSpacing(spacing.balanced) || !isSpacing(spacing.airy) || source.match(/"/g)?.length !== 4) {
    throw new Error('Expected balanced and airy integers from 0 to 16');
  }
  return spacing;
}

function browserProfile(base, head) {
  try {
    const changes = gitChanges(base, head);
    const [change] = changes;
    if (changes.length === 1 && change.file === spacingPath) {
      if (change.status !== 'M' || change.oldMode !== '100644' || change.newMode !== '100644') {
        return 'full';
      }
      const spec = git(['ls-tree', '--full-tree', base, '--', spacingSpec], {encoding: 'utf8'});
      if (!spec.startsWith('100644 blob ')) return 'full';
      const before = readSpacing(change.oldBlob);
      const after = readSpacing(change.newBlob);
      if (before.balanced !== after.balanced || before.airy !== after.airy) {
        return 'article-pair-spacing';
      }
      return 'full';
    }

    return changes.every(({file}) => releasePaths.some((rule) => rule.test(file))) ? 'release' : 'full';
  } catch {
    return 'full';
  }
}

console.log(browserProfile(process.argv[2], process.argv[3]));
