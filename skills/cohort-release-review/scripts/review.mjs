import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const validLabel = (value) => typeof value === 'string' && /^[A-Za-z0-9_][A-Za-z0-9_-]{0,79}$/.test(value);

export function validatePolicy(policy) {
  if (!policy || !validLabel(policy.environment) || !validLabel(policy.feature)) {
    throw new Error('Policy needs a named environment and a valid feature name.');
  }
  const { probes } = policy;
  if (!Array.isArray(probes) || probes.length < 3 || probes.length > 20) {
    throw new Error('Provide 3–20 release probes.');
  }
  const names = new Set();
  const identities = new Set();
  for (const probe of probes) {
    if (!probe || !validLabel(probe.name) || typeof probe.enabled !== 'boolean' ||
        (probe.identity !== null && !validLabel(probe.identity)) ||
        names.has(probe.name) || identities.has(probe.identity)) {
      throw new Error('Each probe needs a unique name and identity (or null), and an enabled boolean.');
    }
    names.add(probe.name);
    identities.add(probe.identity);
  }
  if (!probes.some((probe) => probe.identity === null && !probe.enabled) ||
      !probes.some((probe) => probe.identity !== null && probe.enabled) ||
      !probes.some((probe) => probe.identity !== null && !probe.enabled)) {
    throw new Error('Include a disabled anonymous baseline, an enabled canary and a disabled identified control.');
  }
  return policy;
}

function sdkEndpoint(input = 'https://edge.api.flagsmith.com') {
  const endpoint = new URL(input);
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname);
  if ((endpoint.protocol !== 'https:' && !(loopback && endpoint.protocol === 'http:')) ||
      endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    throw new Error('Use an HTTPS SDK URL, or HTTP on loopback, without embedded credentials.');
  }
  return endpoint;
}

export async function review(policy, { cli = 'flagsmith', environmentKey, environmentName, sdkUrl, measure = false } = {}) {
  validatePolicy(policy);
  if (!environmentKey?.trim()) throw new Error('Set REVIEW_FLAGSMITH_SDK_KEY for the selected environment.');
  if (policy.environment !== environmentName) {
    throw new Error('Policy environment must match REVIEW_FLAGSMITH_ENVIRONMENT.');
  }
  const endpoint = sdkEndpoint(sdkUrl);
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    !/^(FLAGSMITH_|REVIEW_FLAGSMITH_)/i.test(name)));
  const hostScope = endpoint.host.replace(/[\[\]]/g, '').replace(/-/g, '__').replace(/[.:]/g, '_');
  env[`FLAGSMITH_ENVIRONMENT_KEY_${hostScope}`] = environmentKey;
  const cwd = await mkdtemp(join(tmpdir(), 'flagsmith-cohort-review-'));
  const config = join(cwd, 'flagsmith.json');
  const cases = [];
  let projectedBytes = 0;
  let fullBytes = 0;
  let projectedText = '';
  let fullText = '';
  try {
    await writeFile(config, '{}');
    for (const probe of policy.probes) {
      const args = ['evaluate', policy.feature, '--no-input', '--config-path', config, '--sdk-api-url', endpoint.href];
      if (probe.identity !== null) args.push('--identity', probe.identity);
      let observed;
      try {
        const result = await run(cli, [...args, '--jq', '.enabled'], { cwd, env, timeout: 8000, windowsHide: true });
        projectedBytes += Buffer.byteLength(result.stdout);
        projectedText += result.stdout;
        observed = JSON.parse(result.stdout);
        if (typeof observed !== 'boolean') throw new Error('Expected a Boolean CLI result.');
        if (measure) {
          const full = await run(cli, [...args, '--json'], { cwd, env, timeout: 8000, windowsHide: true });
          fullBytes += Buffer.byteLength(full.stdout);
          fullText += full.stdout;
        }
        cases.push({ probe: probe.name, expected: probe.enabled, observed });
      } catch {
        cases.push({ probe: probe.name, expected: probe.enabled, error: 'evaluation-failed' });
      }
    }
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
  const result = {
    environment: policy.environment,
    feature: policy.feature,
    decision: cases.every((item) => item.expected === item.observed) ? 'allow' : 'block',
    checks: cases
  };
  return { result, projectedBytes, fullBytes, ...(measure ? { projectedText, fullText } : {}) };
}

async function main() {
  if (process.argv.length !== 3) throw new Error('Usage: node review.mjs <policy.json>');
  const policy = JSON.parse((await readFile(process.argv[2], 'utf8')).replace(/^\uFEFF/, ''));
  const { result } = await review(policy, {
    cli: process.env.REVIEW_FLAGSMITH_CLI,
    environmentName: process.env.REVIEW_FLAGSMITH_ENVIRONMENT,
    environmentKey: process.env.REVIEW_FLAGSMITH_SDK_KEY,
    sdkUrl: process.env.REVIEW_FLAGSMITH_SDK_URL
  });
  console.log(JSON.stringify(result));
  process.exitCode = result.decision === 'allow' ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof SyntaxError ? 'Policy is not valid JSON.' :
      error instanceof TypeError ? 'SDK URL is invalid.' :
      error.code ? 'Could not read the policy.' : error.message);
    process.exitCode = 2;
  });
}
