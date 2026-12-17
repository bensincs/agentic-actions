import { createHash } from 'node:crypto';

export function need(ok, code = 'invalid-contract') { if (!ok) throw new Error(code); }
export const hash = value => createHash('sha256').update(typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value)).digest('hex');
export const sha = s => typeof s === 'string' && /^[a-f0-9]{40}$/.test(s);
export function repo(s) {
  need(typeof s === 'string' && /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/.test(s), 'invalid-repository');
  need(!s.endsWith('.git'), 'invalid-repository'); return s;
}
export function pathName(p) {
  need(typeof p === 'string' && p.length <= 240 && /^[A-Za-z0-9_./-]+$/.test(p), 'invalid-path');
  need(p.split('/').every(x => x && x !== '.' && x !== '..') && !p.startsWith('-'), 'invalid-path');
  return p;
}
const protectedComponent = /^(?:\.git|\.github|\.pi|\.claude|\.codex|\.ssh|\.aws|\.azure|\.docker|\.config|node_modules|vendor|dist|build|coverage)$/i;
const protectedFile = /(?:^|\/)(?:\.env(?:\..*)?|\.npmrc|\.netrc|\.gitconfig|\.bashrc|\.bash_profile|\.zshrc|auth\.json|models\.json|settings\.json|credentials.*|.*\.(?:pem|key|p12)|AGENTS(?:\.override)?\.md|CLAUDE\.md)$/i;
export function protectedPath(p) {
  return p.split('/').some(x => protectedComponent.test(x)) || protectedFile.test(p);
}
export function executionPolicy(route) {
  // Deliberate projection: no repository identities, provider config, or App data.
  return {
    allowedPaths: [...route.allow], setup: [...route.setup], checks: [...route.checks],
    runtime: { image: route.image, workspace: '/workspace', tools: ['docker_bash'],
      constraints: 'Nonroot Docker only; no host tools, credentials, Docker socket or .git metadata. Read-only rootfs; 1 CPU, 1 GiB RAM, 64 PIDs; 60 seconds/command, 64 KB output. Required runtimes must already exist in the reviewed image; no host fallback.' },
    network: { coding: 'none', checks: 'none', setup: route.network === 'setup' ? 'bridge (public anonymous downloads only; no credentials)' : 'none' },
    files: { protectedComponent: protectedComponent.toString(), protectedFile: protectedFile.toString(),
      constraints: 'Allowed paths are exact files or directory prefixes ending in /. Protected paths remain forbidden even if allowed. Only regular non-executable UTF-8 files without NUL may change; preserve unchanged binary/executable assets and modes. No symlinks, submodules, hardlinks or chmod. At most 40 changed files / 512 KB changed content. No Git operations or workflow changes. Independent fresh setup/checks must pass without mutating publishable files; no agent-only caches/dependencies.',
      ignoredRootDirectoriesOnlyIfAbsentFromBaseline: ['node_modules', 'dist', 'build', 'coverage', '.cache'] },
  };
}
export function routeConfig(config, source, labels) {
  need(config?.version === 1 && Array.isArray(config.routes) && config.routes.length <= 50, 'invalid-config');
  const routes = config.routes.filter(r => r.source === source && labels.includes(r.label));
  need(routes.length === 1, 'ambiguous-route');
  const r = routes[0]; repo(r.source); repo(r.target);
  need([r.source_id, r.target_id].every(id => Number.isSafeInteger(id) && id > 0), 'repository-ids-required');
  need(/^target:[a-z0-9-]{1,60}$/.test(r.label), 'invalid-route-label');
  need(typeof r.branch === 'string' && /^[A-Za-z0-9][A-Za-z0-9_/-]{0,100}$/.test(r.branch) && !r.branch.includes('..') && !r.branch.includes('//') && !r.branch.endsWith('/'), 'invalid-branch');
  need(typeof r.image === 'string' && /^[a-z0-9][a-z0-9./:_-]*@sha256:[a-f0-9]{64}$/.test(r.image), 'image-must-be-digest-pinned');
  need(Array.isArray(r.allow) && r.allow.length > 0 && r.allow.length <= 30, 'missing-allowlist');
  r.allow.forEach(p => { pathName(p.endsWith('/') ? p.slice(0, -1) : p); need(!protectedPath(p), 'protected-allowlist'); });
  for (const list of [r.setup, r.checks]) need(Array.isArray(list) && list.length <= 10 && list.every(c => typeof c === 'string' && c.length > 0 && c.length <= 4000), 'invalid-commands');
  need(r.checks.length > 0, 'checks-required');
  need(['none', 'setup'].includes(r.network), 'invalid-network');
  need(r.provider && ['github-copilot', 'openai-compatible'].includes(r.provider.kind) && r.provider.api === 'openai-completions', 'unsupported-provider');
  need(typeof r.provider.model === 'string' && /^[A-Za-z0-9._/-]{1,100}$/.test(r.provider.model), 'invalid-model');
  need(r.provider.reasoningEffort === undefined || ['none', 'minimal', 'low', 'medium', 'high'].includes(r.provider.reasoningEffort), 'invalid-reasoning-effort');
  need(r.provider.maxTokens === undefined || (Number.isSafeInteger(r.provider.maxTokens) && r.provider.maxTokens >= 256 && r.provider.maxTokens <= 16384), 'invalid-output-budget');
  const u = new URL(r.provider.baseUrl); need(u.protocol === 'https:' && !u.username && !u.password && !u.search && !u.hash, 'invalid-provider-url');
  for (const flag of ['allow_public_target', 'allow_target_artifacts_in_source']) need(r[flag] === undefined || typeof r[flag] === 'boolean', 'invalid-visibility-policy');
  return structuredClone(r);
}
export function allowed(p, r) {
  pathName(p); need(!protectedPath(p) && r.allow.some(a => a.endsWith('/') ? p.startsWith(a) : p === a), 'path-not-allowed');
}
export function files(input) {
  need(Array.isArray(input) && input.length <= 1500, 'too-many-files');
  let total = 0; const seen = new Set();
  for (const f of input) {
    pathName(f.path); need(!seen.has(f.path), 'duplicate-path'); seen.add(f.path);
    need(['100644', '100755'].includes(f.mode) && typeof f.content === 'string' && f.content.length <= 350000 && /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(f.content), 'unsupported-file');
    const b = Buffer.from(f.content, 'base64');
    need(b.toString('base64') === f.content && b.length <= 256000, 'unsupported-bytes');
    need(f.hash === hash(b), 'file-hash-mismatch'); total += b.length;
  }
  need(total <= 4_000_000, 'snapshot-too-large');
  for (const p of seen) { const parts = p.split('/'); parts.pop(); while (parts.length) { need(!seen.has(parts.join('/')), 'file-directory-conflict'); parts.pop(); } }
  return input;
}
function editable(f) {
  if (!f) return;
  const b = Buffer.from(f.content, 'base64');
  need(f.mode === '100644' && !b.includes(0) && Buffer.from(b.toString('utf8')).equals(b), 'unsupported-change');
}
export function credentialPrecheck(values, entries, credentials) {
  const keys = credentials.filter(k => typeof k === 'string' && k.length > 0).map(k => Buffer.from(k));
  function scan(value) {
    if (typeof value === 'string' || Buffer.isBuffer(value)) {
      const b = Buffer.from(value); for (const key of keys) need(!b.includes(key), 'known-credential-present');
    } else if (value && typeof value === 'object') { for (const [k, v] of Object.entries(value)) { scan(k); scan(v); } }
  }
  scan(values); for (const f of entries) { scan(f.path); scan(Buffer.from(f.content, 'base64')); }
}
export function changes(base, candidate, r) {
  files(base); files(candidate);
  const a = new Map(base.map(f => [f.path, f])), b = new Map(candidate.map(f => [f.path, f]));
  const changed = [...new Set([...a.keys(), ...b.keys()])].filter(p => a.get(p)?.hash !== b.get(p)?.hash || a.get(p)?.mode !== b.get(p)?.mode).sort();
  need(changed.length > 0 && changed.length <= 40, 'empty-or-oversized-change');
  let bytes = 0;
  const result = changed.map(p => { allowed(p, r); const f = b.get(p); editable(a.get(p)); editable(f); bytes += f ? Buffer.byteLength(f.content, 'base64') : 0; return f || { path: p, delete: true }; });
  need(bytes <= 512000, 'proposal-too-large'); return result;
}
export function apply(base, delta, r) {
  need(Array.isArray(delta) && delta.length > 0 && delta.length <= 40, 'invalid-delta');
  const m = new Map(base.map(f => [f.path, f])); const seen = new Set();
  for (const f of delta) { allowed(f.path, r); need(!seen.has(f.path), 'duplicate-path'); seen.add(f.path); if (f.delete === true) { need(m.has(f.path) && Object.keys(f).length === 2, 'invalid-deletion'); m.delete(f.path); } else { files([f]); m.set(f.path, f); } }
  const out = [...m.values()].sort((a,b) => a.path.localeCompare(b.path)); files(out);
  need(hash(changes(base, out, r)) === hash(delta), 'noncanonical-delta'); return out;
}
export function nativeActors(env = process.env) {
  const actor = env.GITHUB_ACTOR, triggeringActor = env.GITHUB_TRIGGERING_ACTOR;
  const humanLogin = value => typeof value === 'string' && /^(?!.*--)[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(value);
  need(humanLogin(actor) && humanLogin(triggeringActor), 'invalid-native-actor');
  need(triggeringActor === actor, 'cross-actor-rerun-refused');
  return { actor, triggeringActor };
}
export function binding(env = process.env) {
  const actors = nativeActors(env);
  repo(env.GITHUB_REPOSITORY);
  need(/^\d+$/.test(env.GITHUB_RUN_ID) && /^\d+$/.test(env.GITHUB_RUN_ATTEMPT), 'invalid-run');
  need(/^[1-9]\d*$/.test(env.GITHUB_REPOSITORY_ID) && /^[1-9]\d*$/.test(env.GITHUB_ACTOR_ID), 'invalid-native-identity');
  return { source: env.GITHUB_REPOSITORY, sourceID: env.GITHUB_REPOSITORY_ID, ...actors, actorID: env.GITHUB_ACTOR_ID, run: env.GITHUB_RUN_ID, attempt: env.GITHUB_RUN_ATTEMPT };
}
