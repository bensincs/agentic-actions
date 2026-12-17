import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { need, files, hash } from './contracts.mjs';

const cleanEnv = { PATH: '/usr/bin:/bin', LANG: 'C.UTF-8' };
export async function docker(args, { timeout = 30000, signal, max = 64000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn('/usr/bin/docker', args, { env: cleanEnv, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '', bytes = 0, failed = false;
    const fail = () => { failed = true; child.kill('SIGKILL'); };
    const timer = setTimeout(fail, timeout); const abort = () => fail();
    if (signal?.aborted) fail(); else signal?.addEventListener('abort', abort, { once: true });
    for (const stream of [child.stdout, child.stderr]) stream.on('data', b => { bytes += b.length; if (bytes > max) fail(); else output += b.toString('utf8'); });
    child.on('error', () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); reject(new Error('docker-unavailable')); });
    child.on('close', code => { clearTimeout(timer); signal?.removeEventListener('abort', abort); failed ? reject(new Error('docker-timeout-or-output-limit')) : resolve({ code, output }); });
  });
}
export class Sandbox {
  constructor(workspace, route) { this.workspace = workspace; this.route = route; this.id = null; }
  async start(network = 'none') {
    need(!this.id && ['none', 'bridge'].includes(network), 'invalid-container-state');
    const uid = process.getuid(); need(uid > 0, 'nonroot-runner-required');
    const name = `issue-${randomUUID()}`;
    // Record the exact generated name before create: cleanup also covers uncertain create results.
    this.id = name;
    const r = await docker(['create', '--name', name, '--label', 'agentic-issue-owned=true', '--pull=never',
      '--user', `${uid}:${process.getgid()}`, '--cap-drop=ALL', '--security-opt=no-new-privileges',
      '--network', network, '--read-only', '--memory=1g', '--memory-swap=1g', '--cpus=1', '--pids-limit=64',
      '--ulimit', 'nofile=256:256', '--ulimit', 'fsize=8388608:8388608', '--ipc=none',
      '--mount', `type=bind,src=${this.workspace},dst=/workspace`, '--tmpfs', '/tmp:rw,noexec,nosuid,size=128m,mode=1777',
      '--workdir', '/workspace', '--entrypoint', '/bin/sleep', this.route.image, 'infinity']);
    need(r.code === 0, 'container-create-failed');
    const s = await docker(['start', name]); need(s.code === 0, 'container-start-failed');
  }
  async exec(command, signal) {
    need(this.id && typeof command === 'string' && command.length <= 8000, 'invalid-command');
    try {
      return await docker(['exec', this.id, '/usr/bin/env', '-i', 'PATH=/usr/local/bin:/usr/bin:/bin', 'HOME=/tmp', 'LANG=C.UTF-8',
        '/bin/bash', '--noprofile', '--norc', '-c', command], { timeout: 60000, signal });
    } catch { await this.stop(); throw new Error('container-command-aborted'); }
  }
  async stop() {
    if (this.stopping) return this.stopping;
    if (!this.id) return;
    const id = this.id;
    this.stopping = (async () => {
      const result = await docker(['rm', '-f', id]);
      // A nonzero cleanup is a blocker; never inspect a workspace while its container might run.
      need(result.code === 0 || /No such container/.test(result.output), 'container-cleanup-failed'); this.id = null;
    })();
    try { await this.stopping; } finally { this.stopping = null; }
  }
}
export async function materialize(dir, entries) {
  files(entries); await fs.mkdir(dir, { recursive: false, mode: 0o700 });
  for (const f of entries) { const p = join(dir, f.path); await fs.mkdir(join(p, '..'), { recursive: true }); await fs.writeFile(p, Buffer.from(f.content, 'base64'), { flag: 'wx', mode: 0o600 }); await fs.chmod(p, f.mode === '100755' ? 0o755 : 0o644); }
}
export const generatedDirs = ['node_modules', 'dist', 'build', 'coverage', '.cache'];
export async function collect(dir, baseline = []) {
  const ignored = generatedDirs.filter(p => !baseline.some(f => f.path === p || f.path.startsWith(`${p}/`)));
  const out = []; let count = 0, total = 0;
  async function walk(parent, prefix = '') {
    const entries = await fs.readdir(parent, { withFileTypes: true });
    for (const e of entries) {
      need(++count <= 2000, 'workspace-too-large');
      const p = prefix ? `${prefix}/${e.name}` : e.name; const absolute = join(parent, e.name);
      need(!e.isSymbolicLink(), 'symlink-refused');
      if (!prefix && e.isDirectory() && ignored.includes(e.name)) continue;
      if (e.isDirectory()) { await walk(absolute, p); continue; }
      const stat = await fs.lstat(absolute); need(stat.isFile() && stat.nlink === 1 && [0o644, 0o755].includes(stat.mode & 0o7777) && stat.size <= 256000, 'unsupported-workspace-file');
      total += stat.size; need(total <= 4_000_000, 'workspace-too-large');
      const b = await fs.readFile(absolute); out.push({ path: p, mode: (stat.mode & 0o777) === 0o755 ? '100755' : '100644', content: b.toString('base64'), hash: hash(b) });
    }
  }
  await walk(dir); return files(out.sort((a,b) => a.path.localeCompare(b.path)));
}
export async function setup(workspace, route, signal) {
  if (!route.setup.length) return;
  const box = new Sandbox(workspace, route);
  try { await box.start(route.network === 'setup' ? 'bridge' : 'none'); for (const c of route.setup) need((await box.exec(c, signal)).code === 0, 'setup-failed'); }
  finally { await box.stop(); }
}
export async function verify(root, baseline, candidate, route, signal) {
  const workspace = join(root, `verify-${randomUUID()}`); await materialize(workspace, candidate);
  const before = hash(await collect(workspace, baseline));
  await setup(workspace, route, signal);
  const box = new Sandbox(workspace, route); const results = [];
  try {
    await box.start();
    for (let i = 0; i < route.checks.length; i++) {
      const r = await box.exec(route.checks[i], signal); results.push({ index: i, commandHash: hash(route.checks[i]), exit: r.code });
      need(r.code === 0, 'check-failed');
    }
  } finally { await box.stop(); }
  // Setup and checks must not alter any publishable file. Build outputs are not candidates.
  const after = new Map((await collect(workspace, baseline)).map(f => [f.path, f]));
  for (const f of candidate) need(after.get(f.path)?.hash === f.hash && after.get(f.path)?.mode === f.mode, 'verification-mutated-candidate');
  need(before === hash(candidate), 'verification-input-mismatch');
  return results;
}
