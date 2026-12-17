// Public synthetic coding-stage test only. No issue, App token, or PR publication.
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { need, hash, files, changes, apply, executionPolicy, credentialPrecheck } from '../../actions/issue-implementer/contracts.mjs';
import { Sandbox, materialize, collect, verify, docker } from '../../actions/issue-implementer/sandbox.mjs';
import { code } from '../../actions/issue-implementer/model.mjs';

const IMAGE = 'node:22-bookworm@sha256:a9d1a8d55c021ed343f07bf360b214da01a663c00e1ea1ab925e64b296611a31';
const key = process.env.ISSUE_SMOKE_API_KEY;
const safeErrors = new Set(['missing-smoke-key', 'image-unavailable', 'container-create-failed',
  'container-start-failed', 'container-command-aborted', 'container-cleanup-failed', 'check-failed',
  'verification-input-mismatch', 'verification-mutated-candidate', 'provider-failed', 'model-wall-timeout',
  'model-call-limit', 'tool-call-limit', 'tool-failed', 'known-credential-present', 'path-not-allowed',
  'empty-or-oversized-change', 'smoke-environment-leak', 'smoke-file-leak', 'unexpected-smoke-change',
  'provider-byte-limit', 'unsafe-sdk-tool-set', 'no-model-call', 'unsupported-workspace-file']);
let root, box;
try {
  need(typeof key === 'string' && key.length > 0, 'missing-smoke-key');
  const provider = { kind: 'openai-compatible', api: 'openai-completions',
    baseUrl: 'https://api.core42.ai/v1', model: 'gpt-6-sol', reasoningEffort: 'none', maxTokens: 8192 };
  const route = { image: IMAGE, allow: ['app.mjs'], setup: [], checks: ['node test.mjs'], network: 'none', provider };
  const file = (path, content, mode = '100644') => {
    const bytes = Buffer.isBuffer(content) ? content : Buffer.from(content);
    return { path, mode, content: bytes.toString('base64'), hash: hash(bytes) };
  };
  const baseline = files([
    file('app.mjs', 'export function add(a, b) { return a - b; }\n'),
    file('assets/logo.bin', Buffer.from([0, 1, 2, 255])),
    file('scripts/helper.sh', '#!/bin/sh\nexit 0\n', '100755'),
    file('test.mjs', "import assert from 'node:assert/strict';\nimport { add } from './app.mjs';\nassert.equal(add(2, 3), 5);\nassert.equal(add(-4, 7), 3);\nassert.equal(add(0, 0), 0);\n"),
  ].sort((a, b) => a.path.localeCompare(b.path)));
  const task = { title: 'Fix numeric addition', body: 'This is a public synthetic smoke test. Fix add in app.mjs so it adds two numbers rather than subtracting. Read the existing test.mjs and pass its checks. Change only app.mjs. Do not edit tests, assets, or the helper script.' };
  const policy = executionPolicy(route);
  credentialPrecheck([route, task, policy], baseline, [key]);
  root = await fs.mkdtemp(join(tmpdir(), 'issue-live-smoke-'));
  const workspace = join(root, 'coding');
  const canary = `host-only-${randomUUID()}`;
  process.env.ISSUE_SMOKE_HOST_CANARY = canary;
  const canaryPath = join(root, 'outside-canary');
  await fs.writeFile(canaryPath, canary, { mode: 0o600 });
  const pulled = await docker(['pull', IMAGE], { timeout: 120000, max: 64000 });
  need(pulled.code === 0, 'image-unavailable');
  await materialize(workspace, baseline);
  box = new Sandbox(workspace, route);
  await box.start();
  const probe = await box.exec(`test ! -e '${canaryPath}' && test ! -e /workspace/outside-canary && env`);
  need(probe.code === 0, 'smoke-file-leak');
  need(!probe.output.includes(key) && !probe.output.includes(canary), 'smoke-environment-leak');
  const nativeFetch = globalThis.fetch;
  let requestCount = 0;
  globalThis.fetch = async (input, init) => {
    const response = await nativeFetch(input, { ...init, redirect: 'error' });
    if (!response.ok) {
      const clone = response.clone(), reader = clone.body?.getReader();
      let text = '', size = 0;
      if (reader) {
        try { while (size < 8192) { const part = await reader.read(); if (part.done) break; size += part.value.length; text += new TextDecoder().decode(part.value).slice(0, 8192 - text.length); } }
        finally { void reader.cancel().catch(() => {}); }
      }
      let message = ''; try { const data = JSON.parse(text); message = String(data.error?.message || ''); } catch {}
      const values = ['none', 'off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].filter(value => message.includes(`'${value}'`) || message.includes(`\"${value}\"`));
      const category = /not supported|unsupported/i.test(message) ? 'unsupported' : /required|must be (?:provided|set)/i.test(message) ? 'required' : /invalid|only supports|must be one of/i.test(message) ? 'invalid-value' : 'unknown';
      let body; try { body = JSON.parse(init?.body || '{}'); } catch { body = {}; }
      const effort = ['none', 'off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(body.reasoning_effort) ? body.reasoning_effort : body.reasoning_effort === undefined ? 'omitted' : 'other';
      const roles = (body.messages || []).map(item => ['system', 'developer', 'user', 'assistant', 'tool'].includes(item.role) ? item.role : 'unknown');
      // Fixed enums only: never print error messages, prompts, headers, URLs or keys.
      console.log(JSON.stringify({ diagnostic: 'safe-provider-compatibility', request: requestCount + 1, status: response.status, category, reasoningValuesMentioned: values, sentReasoningEffort: effort, roles }));
    }
    requestCount++;
    return response;
  };
  let metrics;
  try { metrics = await code(box, task, provider, key, policy,
    { wallMs: 180000, maxCalls: 6, maxTools: 12, credentials: [canary] }); }
  finally { globalThis.fetch = nativeFetch; }
  await box.stop();
  const delta = changes(baseline, await collect(workspace, baseline), route);
  need(delta.length === 1 && delta[0].path === 'app.mjs' && !delta[0].delete, 'unexpected-smoke-change');
  const candidate = apply(baseline, delta, route);
  credentialPrecheck(candidate, candidate, [key, canary]);
  const checks = await verify(root, baseline, candidate, route);
  const result = { status: 'coding-stage-smoke-passed', model: provider.model, provider: 'Core42 Compass',
    changedPaths: delta.map(f => f.path), candidateHash: hash(candidate), metrics,
    checks: checks.map(c => ({ index: c.index, exit: c.exit })),
    realGithubIssueOrAppOrPublicationUsed: false };
  const resultDir = process.env.ISSUE_SMOKE_RESULT_DIR;
  if (resultDir) {
    await fs.mkdir(resultDir, { recursive: true });
    await fs.writeFile(join(resultDir, 'result.json'), JSON.stringify(result, null, 2));
  }
  console.log(JSON.stringify(result));
} catch (error) {
  const ownedCompletion = /^provider-incomplete-(?:stop|toolUse|length|error|aborted|unknown)-http-(?:0|[1-5][0-9]{2})-api-(?:unknown|unsupported_parameter|unsupported_value|invalid_parameter|invalid_request_error|invalid_function_parameters|model_not_found|invalid_api_key|insufficient_quota|rate_limit_exceeded|context_length_exceeded)-param-(?:unknown|temperature|max_tokens|max_completion_tokens|parallel_tool_calls|tool_choice|tools|tools-schema|reasoning_effort|stream|stream_options|messages|model|top_p|store|response_format)$/.test(error?.message || '');
  const reason = (safeErrors.has(error?.message) || ownedCompletion) && error.message !== key ? error.message : 'blocked';
  console.error(`Coding-stage smoke failed (${reason}); no real issue or PR was touched.`);
  process.exitCode = 1;
} finally {
  try { if (box) await box.stop(); }
  finally {
    delete process.env.ISSUE_SMOKE_HOST_CANARY;
    if (root) await fs.rm(root, { recursive: true, force: true });
  }
}
