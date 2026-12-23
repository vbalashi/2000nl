const assert = require('node:assert/strict');

// Keep stable check names. A successful sibling or a previous attempt is
// insufficient even if GitHub reports the workflow as successful.
function checkCompletion(job, needs, sha, attempt) {
  assert.match(sha, /^[0-9a-f]{40}$/);
  assert.match(attempt, /^[1-9][0-9]*$/);
  assert.equal(needs.profile.result, 'success', 'profile selection failed');
  const profile = needs.profile.outputs.name;
  assert.ok(['full', 'release', 'article-pair-spacing'].includes(profile), 'unknown profile');
  const expected = {
    application: {
      application_checks: true,
      ui_1: profile !== 'article-pair-spacing',
      ui_2: profile !== 'article-pair-spacing',
    },
    browser: {
      browser_webkit: true,
      browser_pilot: profile === 'full',
      browser_core_1: profile === 'full',
      browser_core_2: profile === 'full',
      browser_core_3: profile === 'full',
      browser_assistant: profile === 'full',
    },
  };
  assert.ok(Object.hasOwn(expected, job));
  assert.deepEqual(Object.keys(needs).sort(), ['profile', ...Object.keys(expected[job])].sort());
  for (const [id, required] of Object.entries(expected[job])) {
    assert.equal(needs[id].result, required ? 'success' : 'skipped', id);
    if (required) {
      assert.equal(needs[id].outputs.receipt, [id, profile, sha, attempt].join('/'), id);
    }
  }
}

if (require.main === module) {
  const { GITHUB_JOB, RESULTS, GITHUB_SHA, GITHUB_RUN_ATTEMPT } = process.env;
  checkCompletion(GITHUB_JOB, JSON.parse(RESULTS), GITHUB_SHA, GITHUB_RUN_ATTEMPT);
}
module.exports = checkCompletion;
