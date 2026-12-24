const { execFileSync } = require('node:child_process');
const { appendFileSync } = require('node:fs');
function needsChecks(files) {
  return !files?.length || files.some((file) => !(/^[^/]+\.md$/.test(file) || /^(LICENSE|NOTICE)$/.test(file) || /^docs\//.test(file) || /^\.github\/ISSUE_TEMPLATE\//.test(file)));
}
function main() {
  let files = null;
  const base = process.env.BASE_SHA;
  const head = process.env.HEAD_SHA;
  if (base && head && !/^0+$/.test(base)) {
    try { files = execFileSync('git', ['diff', '--name-only', base, head, '--'], { encoding: 'utf8' }).trim().split('\n').filter(Boolean); } catch { /* fail open */ }
  }
  const run = needsChecks(files);
  appendFileSync(process.env.GITHUB_OUTPUT, `run=${run}\n`);
  console.log(run ? 'Pipeline inputs changed: running tests and types.' : 'Documentation only: no dependency install or test run needed.');
}
module.exports = { needsChecks };
if (require.main === module) main();
