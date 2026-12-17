import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { need, hash, binding, files, changes, apply, credentialPrecheck, executionPolicy } from './contracts.mjs';
import { GitHub, select, targetAssignment, revalidate } from './github.mjs';
import { materialize, collect, setup, Sandbox, verify, docker } from './sandbox.mjs';
import { publish, validateProposal } from './publish.mjs';

const env = process.env;
async function read(dir, name) {
  const p = join(dir, name), stat = await fs.lstat(p); need(stat.isFile() && !stat.isSymbolicLink() && stat.size <= 8_000_000, 'invalid-artifact');
  return JSON.parse(await fs.readFile(p, 'utf8'));
}
async function write(dir, name, value) { await fs.mkdir(dir, { recursive: true }); await fs.writeFile(join(dir, name), JSON.stringify(value), { flag: 'wx', mode: 0o600 }); }
function current(a) { need(a.version === 1 && hash(a.binding) === hash(binding()), 'wrong-run-artifact'); }
async function main() {
  // Native identity policy precedes every phase, artifact read and API client.
  binding();
  const phase = process.argv[2];
  if (phase === 'select') {
    const selected = await select(new GitHub(env.SOURCE_TOKEN), { source: env.GITHUB_REPOSITORY, actor: env.GITHUB_ACTOR,
      number: Number(env.ISSUE_NUMBER), configPath: '.github/issue-implementer.json' });
    await write(env.OUTPUT_DIR, 'selection.json', selected);
    const [owner, repository] = selected.route.target.split('/');
    need(env.GITHUB_OUTPUT, 'missing-github-output'); await fs.appendFile(env.GITHUB_OUTPUT, `owner=${owner}\nrepository=${repository}\n`);
  } else if (phase === 'prepare') {
    const s = await read(env.INPUT_DIR, 'selection.json');
    // Selection was made before token minting. Re-fetch again with source-only auth.
    const source = new GitHub(env.SOURCE_TOKEN), target = new GitHub(env.TARGET_TOKEN);
    const fresh = await select(source, s); need(hash(fresh) === hash(s), 'stale-selection');
    const assignment = { ...await targetAssignment(target, s), binding: binding() };
    const baseline = await target.snapshot(assignment.route.target, assignment.base);
    for (const f of baseline) for (const secret of [env.SOURCE_TOKEN, env.TARGET_TOKEN].filter(Boolean)) need(!Buffer.from(f.content, 'base64').includes(Buffer.from(secret)), 'credential-in-baseline');
    await write(env.OUTPUT_DIR, 'assignment.json', assignment); await write(env.OUTPUT_DIR, 'baseline.json', baseline);
  } else if (phase === 'code') {
    need(!env.TARGET_TOKEN && !env.APP_PRIVATE_KEY, 'forbidden-model-credential');
    const a = await read(env.INPUT_DIR, 'assignment.json'), base = files(await read(env.INPUT_DIR, 'baseline.json')); current(a);
    const issue = await new GitHub(env.SOURCE_TOKEN).call(`/repos/${a.source}/issues/${a.number}`);
    const task = { title: issue.title, body: issue.body || '' }; need(hash(task) === a.taskHash, 'stale-task');
    const { providerKey } = await import('./model.mjs');
    const policy = executionPolicy(a.route);
    const key = providerKey(a.route.provider, env);
    const credentials = [key, env.SOURCE_TOKEN, env.COPILOT_PROVIDER_KEY, env.OPENAI_PROVIDER_KEY];
    // Before materialization, setup, container creation, or any provider prompt.
    credentialPrecheck([a, task, policy], base, credentials);
    const root = await fs.mkdtemp(join(tmpdir(), 'issue-work-')); const workspace = join(root, 'coding');
    try {
      const pulled = await docker(['pull', a.route.image], { timeout: 120000, max: 64000 }); need(pulled.code === 0, 'image-unavailable');
      await materialize(workspace, base); await setup(workspace, a.route);
      const box = new Sandbox(workspace, a.route);
      try { await box.start(); const { code } = await import('./model.mjs'); await code(box, task, a.route.provider, key, policy, { credentials }); }
      finally { await box.stop(); }
      const delta = changes(base, await collect(workspace, base), a.route);
      const candidate = apply(base, delta, a.route);
      // Reject any known host credential present in outbound candidate bytes. Never upload logs.
      credentialPrecheck([], candidate, credentials);
      const checks = await verify(root, base, candidate, a.route);
      const proposal = { version: 1, binding: a.binding, assignmentHash: hash(a), baselineHash: hash(base), changes: delta, candidateHash: hash(candidate), checks };
      validateProposal(a, base, proposal); await write(env.OUTPUT_DIR, 'proposal.json', proposal);
    } finally { await fs.rm(root, { recursive: true, force: true }); }
  } else if (phase === 'publish') {
    need(!env.PROVIDER_KEY && !env.COPILOT_PROVIDER_KEY && !env.OPENAI_PROVIDER_KEY, 'provider-key-in-publisher');
    const a = await read(env.INPUT_DIR, 'assignment.json'), base = files(await read(env.INPUT_DIR, 'baseline.json')); current(a);
    const p = await read(env.PROPOSAL_DIR, 'proposal.json');
    const result = await publish(new GitHub(env.SOURCE_TOKEN), new GitHub(env.TARGET_TOKEN), a, base, p, env.APP_SLUG);
    console.log(JSON.stringify(result));
  } else if (phase === 'target') {
    const a = await read(env.INPUT_DIR, 'assignment.json'); current(a);
    const s = await select(new GitHub(env.SOURCE_TOKEN), a);
    need(hash(s) === hash(Object.fromEntries(Object.keys(s).map(k => [k, a[k]]))), 'stale-selection');
    const [owner, repository] = s.route.target.split('/'); await fs.appendFile(env.GITHUB_OUTPUT, `owner=${owner}\nrepository=${repository}\n`);
  } else throw new Error('unknown-phase');
}
// Deliberately inert failure output: exceptions can contain provider/repository data.
main().catch(() => { console.error('issue-implementer: blocked; no success claimed. Review trusted phase and configuration. Writes, if attempted, are not retried.'); process.exitCode = 1; });
