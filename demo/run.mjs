import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { review, validatePolicy } from '../skills/cohort-release-review/scripts/review.mjs';

const key = 'demo-sdk-key-local-only';
const policy = JSON.parse(await readFile(new URL('./policy.json', import.meta.url), 'utf8'));
const cli = process.env.REVIEW_FLAGSMITH_CLI || 'flagsmith';
let scenario = 'aligned';
const requests = [];

function state(enabled) {
  return {
    feature: { id: 10, name: 'invoice_preview', type: 'STANDARD' },
    enabled,
    feature_state_value: 'internal configuration never needed by a Boolean release check',
    reason: 'local replay',
    variant: enabled ? 'preview' : 'classic'
  };
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url, 'http://127.0.0.1');
  let payload = '';
  for await (const chunk of request) payload += chunk;
  let body;
  try { body = payload ? JSON.parse(payload) : {}; } catch { body = {}; }
  const identity = body.identifier ?? url.searchParams.get('identifier');
  const transient = body.transient === true || url.searchParams.get('transient') === 'true';
  const sdkKey = request.headers['x-environment-key'];
  requests.push({ method: request.method, path: url.pathname, identity, transient, authorized: sdkKey === key });
  const reply = (status, json) => {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(json));
  };
  if (sdkKey !== key) return reply(401, { detail: 'Invalid local fixture key' });
  if (url.pathname === '/api/v1/flags/' && request.method === 'GET') return reply(200, [state(false)]);
  if (url.pathname !== '/api/v1/identities/' || !transient || !['qa-pilot', 'qa-control'].includes(identity)) {
    return reply(400, { detail: 'This fixture permits only known transient identity probes' });
  }
  if (scenario === 'unavailable' && identity === 'qa-control') return reply(503, { detail: 'Simulated outage' });
  return reply(200, { flags: [state(identity === 'qa-pilot' || scenario === 'cohort-leak')], traits: [] });
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const sdkUrl = `http://127.0.0.1:${server.address().port}`;
const options = { cli, sdkUrl, environmentKey: key, environmentName: 'staging' };
const run = promisify(execFile);
const script = fileURLToPath(new URL('../skills/cohort-release-review/scripts/review.mjs', import.meta.url));
const manifest = fileURLToPath(new URL('./policy.json', import.meta.url));
const reviewEnv = {
  ...process.env,
  REVIEW_FLAGSMITH_CLI: cli,
  REVIEW_FLAGSMITH_SDK_URL: sdkUrl,
  REVIEW_FLAGSMITH_SDK_KEY: key,
  REVIEW_FLAGSMITH_ENVIRONMENT: 'staging'
};
try {
  const aligned = await review(policy, { ...options, measure: true });
  assert.equal(aligned.result.decision, 'allow', JSON.stringify({ result: aligned.result, requests }));
  assert.deepEqual(aligned.result.checks.map((item) => item.observed), [false, true, false]);
  assert.equal(aligned.projectedText.trim().split(/\r?\n/).length, 3);
  assert.ok(aligned.projectedBytes < aligned.fullBytes);
  assert.ok(!aligned.projectedText.includes('internal configuration'));
  assert.ok(aligned.fullText.includes('internal configuration'));
  const receipt = await run(process.execPath, [script, manifest], { env: reviewEnv });
  assert.equal(JSON.parse(receipt.stdout).decision, 'allow');

  scenario = 'cohort-leak';
  const leak = (await review(policy, options)).result;
  assert.equal(leak.decision, 'block');
  assert.deepEqual(leak.checks[2], { probe: 'control', expected: false, observed: true });
  await assert.rejects(run(process.execPath, [script, manifest], { env: reviewEnv }), (error) =>
    error.code === 1 && JSON.parse(error.stdout).decision === 'block');

  scenario = 'unavailable';
  const unavailable = (await review(policy, options)).result;
  assert.equal(unavailable.decision, 'block');
  assert.equal(unavailable.checks[2].error, 'evaluation-failed');

  assert.ok(requests.every(({ authorized, identity, transient }) => authorized && (identity === null || transient)));
  assert.throws(() => validatePolicy({ ...policy, probes: policy.probes.slice(0, 2) }), /3–20/);
  assert.throws(() => validatePolicy({ ...policy, probes: [...policy.probes, policy.probes[0]] }), /unique/);
  await assert.rejects(review(policy, { ...options, environmentName: 'production' }), /must match/);

  console.log(JSON.stringify({
    backend: 'Simulated Flagsmith SDK API on loopback',
    aligned: aligned.result,
    leak,
    unavailable,
    measurement: {
      probes: 3,
      projectedBytes: aligned.projectedBytes,
      unfilteredBytes: aligned.fullBytes,
      ...(process.argv.includes('--measure-text') ? {
        projectedText: aligned.projectedText,
        unfilteredText: aligned.fullText
      } : {})
    }
  }, null, 2));
} finally {
  server.close();
}
