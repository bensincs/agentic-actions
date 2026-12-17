import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { binding } from '../contracts.mjs';

const cli = fileURLToPath(new URL('../cli.mjs', import.meta.url));
function nativeEnv(root) {
  return { PATH: process.env.PATH, GITHUB_REPOSITORY: 'example/hub', GITHUB_REPOSITORY_ID: '101', GITHUB_ACTOR: 'target-writer', GITHUB_TRIGGERING_ACTOR: 'target-writer', GITHUB_ACTOR_ID: '303', GITHUB_RUN_ID: '1', GITHUB_RUN_ATTEMPT: '1', SOURCE_TOKEN: 'dummy-source', TARGET_TOKEN: 'dummy-target', INPUT_DIR: root, PROPOSAL_DIR: root, OUTPUT_DIR: join(root, 'out') };
}
function run(phase, env, preload) {
  const child = spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(preload)}`, cli, phase], { env, encoding: 'utf8', timeout: 15000 });
  assert.equal(child.status, 1, child.stderr);
  assert.match(child.stderr, /issue-implementer: blocked/);
}
test('all five CLI phases reject missing/different/malformed native rerunners before artifacts, API, model or writes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'rerunner-gate-'));
  try {
    const marker = join(root, 'unexpected-operation');
    const preload = `import fs from 'node:fs';
      const tripwire = async () => { fs.writeFileSync(${JSON.stringify(marker)}, 'yes'); throw new Error('operation-tripwire'); };
      globalThis.fetch = tripwire; fs.promises.lstat = tripwire; fs.promises.mkdtemp = tripwire;`;
    for (const phase of ['select', 'prepare', 'code', 'target', 'publish']) {
      for (const actor of [undefined, '', 'source-only', 'bot[bot]']) {
        const env = nativeEnv(root);
        if (actor === undefined) delete env.GITHUB_TRIGGERING_ACTOR; else env.GITHUB_TRIGGERING_ACTOR = actor;
        run(phase, env, preload);
        await assert.rejects(readFile(marker), { code: 'ENOENT' });
      }
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});
test('current artifact guard rejects previous-attempt artifacts in code, target and publish before API access', async () => {
  const root = await mkdtemp(join(tmpdir(), 'rerun-artifact-'));
  try {
    const env = nativeEnv(root), marker = join(root, 'unexpected-network');
    await writeFile(join(root, 'assignment.json'), JSON.stringify({ version: 1, binding: binding(env) }));
    await writeFile(join(root, 'baseline.json'), '[]');
    env.GITHUB_RUN_ATTEMPT = '2';
    delete env.TARGET_TOKEN;
    const preload = `import fs from 'node:fs'; globalThis.fetch = async () => { fs.writeFileSync(${JSON.stringify(marker)}, 'yes'); throw new Error('network-tripwire'); };`;
    for (const phase of ['code', 'target', 'publish']) {
      run(phase, env, preload);
      await assert.rejects(readFile(marker), { code: 'ENOENT' });
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});
