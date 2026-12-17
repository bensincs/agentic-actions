import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, symlink, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hash, files, routeConfig, changes, apply, pathName, repo } from '../contracts.mjs';
import { collect, materialize } from '../sandbox.mjs';
import { validateProposal, identity, publish } from '../publish.mjs';
import { GitHub, select, revalidate, targetAssignment } from '../github.mjs';

export const route = { source: 'example/issue-hub', label: 'target:service', target: 'example/service', branch: 'main',
  image: `node@sha256:${'a'.repeat(64)}`, allow: ['src/', 'test/'], setup: [], checks: ['node --test'], network: 'none',
  provider: { api: 'openai-completions', model: 'synthetic', baseUrl: 'https://provider.example/v1' } };
const config = { version: 1, routes: [route] };
export const file = (path, text) => ({ path, mode: '100644', content: Buffer.from(text).toString('base64'), hash: hash(text) });

test('exactly one reviewed cross-repository route; strict owner/repository/image/commands', () => {
  assert.equal(routeConfig(config, route.source, [route.label]).target, route.target);
  for (const c of [{ ...config, routes: [] }, { ...config, routes: [route, route] }]) assert.throws(() => routeConfig(c, route.source, [route.label]));
  for (const patch of [{ image: 'node:latest' }, { checks: [] }, { target: 'example/service,other' }, { target: 'a/b/c' }, { allow: ['.github/workflows/'] }, { allow: ['.pi/'] }, { network: 'host' }]) assert.throws(() => routeConfig({ version: 1, routes: [{ ...route, ...patch }] }, route.source, [route.label]));
  for (const p of ['../x','x/../y','/etc/passwd','x//y','x\\y','x\ny']) assert.throws(() => pathName(p));
  assert.throws(() => repo('example/service\nrepositories=other'));
});
test('actual permission gate rejects bots/read roles without permissions.push preflight', async () => {
  for (const [type, permission, ok] of [['User','write',true],['User','maintain',true],['User','admin',true],['User','read',false],['Bot','admin',false]]) {
    const api=new GitHub('dummy-token');api.call=async p=>p.startsWith('/users/')?{type,login:'maintainer'}:{permission};
    if(ok)await api.role('example/service','maintainer');else await assert.rejects(api.role('example/service','maintainer'));
  }
});
test('bounded regular UTF8 candidates, protected paths and canonical deletions', () => {
  const base = [file('src/a.js', 'old')], candidate = [file('src/a.js', 'new')];
  const delta = changes(base, candidate, route); assert.deepEqual(apply(base, delta, route), candidate);
  assert.throws(() => changes(base, base, route));
  for (const p of ['.github/workflows/a.yml','.pi/settings.json','src/.env','src/AGENTS.md','src/auth.json','README.md']) assert.throws(() => changes([], [file(p, 'x')], route));
  for (const bad of [[file('src/a','\0')], [file('src/a','a'),file('src/a','b')], [{ ...file('src/a','a'), mode: '100755' }], [file('src/a','a'), file('src/a/b','b')], [file('src/a','x'.repeat(256001))]]) assert.throws(() => files(bad));
});
test('materialization and host diff reject symlink and mode escapes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'issue-test-'));
  try { const ws = join(root, 'w'); await materialize(ws, [file('src/a','x')]); await symlink('/etc/passwd', join(ws,'escape')); await assert.rejects(collect(ws), /symlink/); }
  finally { await rm(root,{ recursive:true, force:true }); }
});
function apiFixture() {
  const state = { issue: { title: 'Synthetic task', body: 'Fix arithmetic', state: 'open', updated_at: 'v1', labels: [{ name: 'pi:implement' }, { name: route.label }] }, permission: 'write', targetPermission: 'write', base: 'a'.repeat(40), privateSource: false, privateTarget: false, config };
  const calls = [];
  const source = { async role(repository, actor) { calls.push(['role',repository,actor]); assert.equal(state.permission, 'write'); }, async head() { return 'b'.repeat(40); }, async call(p) {
    calls.push(p); if (p.includes('/contents/')) return { type:'file', encoding:'base64', size: 100, sha:'c'.repeat(40), content:Buffer.from(JSON.stringify(state.config)).toString('base64') };
    if (p.includes('/issues/')) return state.issue; return { default_branch:'main',private:state.privateSource };
  } };
  const target = { async role() { assert.equal(state.targetPermission,'write'); }, async head() { return state.base; }, async call() { return { private: state.privateTarget }; } };
  return {state,source,target,calls};
}
async function publicationFixture(mode) {
  const f=apiFixture(), a={...await targetAssignment(f.target,await selection(f.source)),binding:{run:'1',attempt:'1'}};
  const base=[file('src/a','old')], candidate=[file('src/a','new')];
  const p={version:1,binding:a.binding,assignmentHash:hash(a),baselineHash:hash(base),changes:changes(base,candidate,route),candidateHash:hash(candidate),checks:[{index:0,exit:0,commandHash:hash(route.checks[0])}]};
  const writes=[]; f.target.snapshot=async()=>base;
  f.target.head=async(_repo,branch)=>branch==='main'?f.state.base:'f'.repeat(40);
  f.target.call=async(path,method='GET',body)=>{
    if(method==='POST') writes.push({path,body});
    if(path.endsWith('/pulls?state=open&per_page=100')) return mode==='existing-pr'?[{body:identity(a).marker}]:[];
    if(path.includes('/git/matching-refs/')) return mode==='old-orphan'?[{ref:`refs/heads/${identity(a).prefix}old`,object:{sha:'e'.repeat(40)}}]:[];
    if(path.includes('/pulls?state=closed'))return[];
    if(path.includes('/git/ref/heads/')) {if(mode==='foreign-branch')return{};throw new Error('github-404');}
    if(path.endsWith('/git/refs')) {if(mode==='uncertain-ref')throw new Error('network-uncertain');return{};}
    if(path==='/graphql') {assert.equal(body.variables.input.expectedHeadOid,a.base);assert.equal(body.variables.input.fileChanges.additions[0].path,'src/a');if(mode==='head-race')return{errors:[{}]};return{data:{createCommitOnBranch:{commit:{oid:'f'.repeat(40)}}}};}
    if(path.includes('/commits/')) {if(mode==='stale-after-commit')f.state.base='e'.repeat(40);return{author:{login:mode==='foreign-author'?'human':'synthetic-app[bot]'},commit:{verification:{verified:mode!=='unsigned',reason:'valid'}}};}
    if(path.endsWith('/pulls'))return{number:42};
    return{private:false};
  };
  return{...f,a,base,p,writes};
}
test('publisher expectedHeadOid, App signature, inert draft PR; never retries/adopts',async()=>{
  const success=await publicationFixture('success');
  assert.equal((await publish(success.source,success.target,success.a,success.base,success.p,'synthetic-app')).number,42);
  const body=success.writes.at(-1).body;assert.equal(body.draft,true);assert.ok(!body.body.includes('Fix arithmetic'));assert.ok(body.body.includes('Fixes example/issue-hub#1'));
  for(const mode of ['existing-pr','foreign-branch','old-orphan','uncertain-ref','head-race','unsigned','foreign-author','stale-after-commit']){
    const f=await publicationFixture(mode);await assert.rejects(publish(f.source,f.target,f.a,f.base,f.p,'synthetic-app'));
    assert.equal(f.writes.filter(w=>w.path.endsWith('/pulls')).length,0);
    assert.ok(f.writes.filter(w=>w.path==='/graphql').length<=1);
    assert.ok(f.writes.filter(w=>w.path.endsWith('/git/refs')).length<=1);
  }
} );
const selection = source => select(source, { source: route.source, actor:'maintainer', number:1, configPath:'.github/issue-implementer.json' });
test('source role and routing precede target access; target actor and visibility gates', async () => {
  const {state,source,target,calls} = apiFixture(); const s = await selection(source); assert.equal(calls[0][0],'role');
  state.targetPermission='read'; await assert.rejects(targetAssignment(target,s)); state.targetPermission='write';
  state.privateSource=true; const privateSelection=await selection(source); await assert.rejects(targetAssignment(target,privateSelection), /private-to-public/);
  state.config={version:1,routes:[{...route,allow_public_target:true}]}; await targetAssignment(target,await selection(source));
});
test('stale label/body/config/base/permission fail closed', async () => {
  for (const mutate of [s=>s.issue.labels.pop(),s=>s.issue.body+='edit',s=>s.issue.state='closed',s=>s.issue.pull_request={},s=>s.base='d'.repeat(40),s=>s.permission='read',s=>s.targetPermission='read',s=>s.config={version:1,routes:[]}]) {
    const {state,source,target}=apiFixture(); const a=await targetAssignment(target,await selection(source)); mutate(state); await assert.rejects(revalidate(source,target,a));
  }
});
test('proposal checks and assignment/run/base binding are mandatory', async () => {
  const {source,target}=apiFixture(); const a={...await targetAssignment(target,await selection(source)),binding:{run:'1',attempt:'1'}};
  const baseline=[file('src/a','old')], candidate=[file('src/a','new')];
  const p={version:1,binding:a.binding,assignmentHash:hash(a),baselineHash:hash(baseline),changes:changes(baseline,candidate,route),candidateHash:hash(candidate),checks:[{index:0,exit:0,commandHash:hash(route.checks[0])}]};
  validateProposal(a,baseline,p);
  for (const patch of [{binding:{run:'2'}},{assignmentHash:'bad'},{candidateHash:'bad'},{checks:[]},{checks:[{index:0,exit:1,commandHash:hash(route.checks[0])}]}]) assert.throws(()=>validateProposal(a,baseline,{...p,...patch}));
  assert.notEqual(identity(a).branch,identity({...a,base:'e'.repeat(40)}).branch);
});
