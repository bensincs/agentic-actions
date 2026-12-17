import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { hash, changes, apply } from '../contracts.mjs';
import { Sandbox, generatedDirs, materialize, collect, verify } from '../sandbox.mjs';

const file = (path, text) => ({ path, mode: '100644', content: Buffer.from(text).toString('base64'), hash: hash(text) });
const route = { allow: ['src/'], setup: [], checks: ['reviewed-check'], network: 'none' };
function inert(t, exec = async () => ({ code: 0, output: '' })) {
  t.mock.method(Sandbox.prototype, 'start', async () => {});
  t.mock.method(Sandbox.prototype, 'exec', exec);
  t.mock.method(Sandbox.prototype, 'stop', async () => {});
}
test('real materialize/collect/verify retains all five tracked generated directories unchanged', async t => {
  inert(t);
  const root = await mkdtemp(join(tmpdir(), 'tracked-generated-'));
  try {
    const base = [...generatedDirs.map(d => file(`${d}/kept.bin`, Buffer.from([0, 255, 128]))), file('src/a.js', 'old')].sort((a,b) => a.path.localeCompare(b.path));
    const ws = join(root, 'coding'); await materialize(ws, base);
    await writeFile(join(ws, 'src/a.js'), 'new');
    const collected = await collect(ws, base), delta = changes(base, collected, route);
    assert.deepEqual(delta, [file('src/a.js', 'new')]);
    const candidate = apply(base, delta, route);
    assert.deepEqual(candidate, collected);
    assert.equal((await verify(root, base, candidate, route))[0].exit, 0);
  } finally { await rm(root, { recursive: true, force: true }); }
});
for (const dir of ['.cache', 'node_modules']) test(`fresh verification cannot use unpublished agent-only ${dir}`, async t => {
  inert(t, async function () {
    try { await readFile(join(this.workspace, dir, 'agent-only')); return { code: 0, output: '' }; }
    catch { return { code: 1, output: '' }; }
  });
  const root = await mkdtemp(join(tmpdir(), 'fresh-generated-'));
  try {
    const base = [file('src/a.js', 'old')], ws = join(root, 'coding'); await materialize(ws, base);
    for (const d of generatedDirs) { await mkdir(join(ws, d)); await writeFile(join(ws, d, 'agent-only'), 'unpublished'); }
    await writeFile(join(ws, 'src/a.js'), 'new');
    const collected = await collect(ws, base);
    assert.deepEqual(collected, [file('src/a.js', 'new')]);
    const candidate = apply(base, changes(base, collected, route), route);
    await assert.rejects(verify(root, base, candidate, route), /check-failed/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
test('fresh checks cannot mutate tracked generated assets', async t => {
  inert(t, async function () { await writeFile(join(this.workspace, 'dist/kept'), 'mutated'); return { code: 0, output: '' }; });
  const root = await mkdtemp(join(tmpdir(), 'mutated-generated-'));
  try {
    const base = [file('dist/kept', 'old'), file('src/a.js', 'old')];
    await assert.rejects(verify(root, base, base, route), /verification-mutated-candidate/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
