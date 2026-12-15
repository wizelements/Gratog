/** Run the entire opt-in suite against a disposable local replica only.
 * Never accept an arbitrary Mongo URI. The tests delete their own databases.
 * Start a new loopback-only replica named rs0 before running this script.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const port = process.env.CHECKOUT_TEST_PORT || '27017';
if (!/^[1-9]\d{3,4}$/.test(port) || Number(port) > 65535 ||
    process.env.VERCEL || process.env.NODE_ENV === 'production' ||
    process.env.CONFIRM_DISPOSABLE_RS0 !== 'tog_checkout_race_ci') {
  throw new Error('Disposable local rs0 confirmation required');
}
const uri = 'mongodb://127.0.0.1:' + port + '/tog_checkout_race_ci?replicaSet=rs0&directConnection=true';
for (const key of ['MONGODB_URI', 'PREORDER_TEST_MONGO_URI']) {
  if (process.env[key] && process.env[key] !== uri) throw new Error('Conflicting database configuration');
}
const dir = mkdtempSync(join(tmpdir(), 'tog-races-'));
try {
  const audit = spawnSync(process.execPath, ['scripts/release/audit-skipped-tests.mjs'], {encoding:'utf8'});
  if (audit.status !== 0) throw new Error('Run the skipped-test audit and review discrepancies first');
  const {tests, observedSkipCount} = JSON.parse(audit.stdout);
  const suites = tests.filter(x => x.count > 0);
  const output = join(dir, 'receipt.json');
  const result = spawnSync(process.execPath, ['node_modules/vitest/vitest.mjs', 'run',
    ...suites.map(x=>x.suite), '--maxWorkers=1', '--minWorkers=1',
    '--reporter=verbose', '--reporter=json', '--outputFile.json='+output], {
    stdio:'inherit', env: {
      PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV:'test',
      DATABASE_PROVIDER:'mongodb', DATABASE_NAME:'tog_checkout_race_ci',
      MONGODB_URI:uri, PREORDER_TEST_MONGO_URI:uri, NEXT_TELEMETRY_DISABLED:'1',
    }
  });
  if (result.status !== 0) throw new Error('Disposable checkout regression failed');
  const report = JSON.parse(readFileSync(output,'utf8'));
  if (!report.success || report.numPassedTests !== observedSkipCount ||
      report.numTotalTests !== observedSkipCount ||
      !suites.every(suite => report.testResults.some(row =>
        row.name.endsWith('/'+suite.suite) && row.assertionResults.length === suite.count &&
        row.assertionResults.every(test=>test.status === 'passed')))) {
    throw new Error('Missing, failed or skipped disposable cases');
  }
  console.log(JSON.stringify({status:'PASS', passed:report.numPassedTests, skipped:0, provider:'local MongoDB', square:'simulated'}));
} finally {
  rmSync(dir,{recursive:true, force:true});
}
