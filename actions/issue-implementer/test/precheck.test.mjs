import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hash, binding } from '../contracts.mjs';

// Run the actual CLI with only synthetic GitHub responses. The preloader forbids
// all network and stops at workspace allocation, before Docker or target execution.
test('CLI credential precheck precedes workspace/materialize/setup/provider; safe control reaches the boundary', async () => {
  const root = await mkdtemp(join(tmpdir(), 'credential-gate-'));
  try {
    const env = { PATH: process.env.PATH, GITHUB_REPOSITORY: 'example/hub', GITHUB_REPOSITORY_ID: '101', GITHUB_ACTOR: 'maintainer', GITHUB_TRIGGERING_ACTOR: 'maintainer', GITHUB_ACTOR_ID: '303', GITHUB_RUN_ID: '1', GITHUB_RUN_ATTEMPT: '1', SOURCE_TOKEN: 'dummy-source-only', OPENAI_PROVIDER_KEY: 'dummy-provider-only', INPUT_DIR: root, OUTPUT_DIR: join(root, 'out') };
    for (const location of ['task', 'assignment', 'setup', 'checks', 'baseline-provider', 'baseline-source', 'safe']) {
      const marker = join(root, `executed-${location}`), fetched = join(root, `fetched-${location}`);
      const task = { title: 'Synthetic task', body: location === 'task' ? env.OPENAI_PROVIDER_KEY : 'Fix synthetic arithmetic' };
      const a = { version: 1, number: 1, source: env.GITHUB_REPOSITORY, binding: binding(env), taskHash: hash(task), route: { allow: ['src/'], network: 'none', image: `node@sha256:${'a'.repeat(64)}`, setup: [], checks: ['true'], provider: { kind: 'openai-compatible', api: 'openai-completions', model: 'synthetic', baseUrl: 'https://provider.example/v1' } } };
      if (location === 'assignment') a.profile = { nested: env.SOURCE_TOKEN };
      if (['setup', 'checks'].includes(location)) a.route[location] = [`printf ${env.OPENAI_PROVIDER_KEY} > would-execute`];
      const bytes = Buffer.from(location === 'baseline-provider' ? `\0${env.OPENAI_PROVIDER_KEY}` : location === 'baseline-source' ? env.SOURCE_TOKEN : 'safe');
      const base = [{ path: 'src/a', mode: '100644', content: bytes.toString('base64'), hash: hash(bytes) }];
      await writeFile(join(root, 'assignment.json'), JSON.stringify(a)); await writeFile(join(root, 'baseline.json'), JSON.stringify(base));
      const preload = `import fs from 'node:fs';
        globalThis.fetch = async url => { if (url !== 'https://api.github.com/repos/example/hub/issues/1') throw new Error('network-forbidden'); fs.writeFileSync(${JSON.stringify(fetched)}, 'yes'); return new Response(${JSON.stringify(JSON.stringify(task))}); };
        fs.promises.mkdtemp = async () => { fs.writeFileSync(${JSON.stringify(marker)}, 'yes'); throw new Error('test-workspace-boundary'); };`;
      const child = spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(preload)}`, fileURLToPath(new URL('../cli.mjs', import.meta.url)), 'code'], { env, encoding: 'utf8', timeout: 15000 });
      assert.equal(child.status, 1, child.stderr); assert.equal(await readFile(fetched, 'utf8'), 'yes');
      if (location === 'safe') assert.equal(await readFile(marker, 'utf8'), 'yes');
      else await assert.rejects(readFile(marker), { code: 'ENOENT' });
      assert.ok(!child.stderr.includes(env.SOURCE_TOKEN) && !child.stderr.includes(env.OPENAI_PROVIDER_KEY));
      assert.match(child.stderr, /issue-implementer: blocked/);
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});
