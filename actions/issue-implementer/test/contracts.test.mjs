import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, symlink, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hash, files, routeConfig, changes, apply, pathName, repo, credentialPrecheck, binding } from '../contracts.mjs';
import { collect, materialize } from '../sandbox.mjs';
import { validateProposal, identity, publish } from '../publish.mjs';
import { GitHub, select, revalidate, targetAssignment, artifactPolicy } from '../github.mjs';

process.env.GITHUB_REPOSITORY = 'example/issue-hub'; process.env.GITHUB_REPOSITORY_ID = '101';
process.env.GITHUB_ACTOR = 'maintainer'; process.env.GITHUB_ACTOR_ID = '303';
process.env.GITHUB_TRIGGERING_ACTOR = 'maintainer';
process.env.GITHUB_RUN_ID = '1'; process.env.GITHUB_RUN_ATTEMPT = '1';
export const route = { source_id: 101, target_id: 202, source: 'example/issue-hub', label: 'target:service', target: 'example/service', branch: 'main',
  image: `node@sha256:${'a'.repeat(64)}`, allow: ['src/', 'test/'], setup: [], checks: ['node --test'], network: 'none',
  provider: { kind: 'openai-compatible', api: 'openai-completions', model: 'synthetic', baseUrl: 'https://provider.example/v1' } };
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
    const api=new GitHub('dummy-token');api.call=async p=>p.startsWith('/users/')?{type,login:'maintainer',id:303}:{permission};
    if(ok)await api.role('example/service','maintainer');else await assert.rejects(api.role('example/service','maintainer'));
  }
});
test('bounded regular UTF8 candidates, protected paths and canonical deletions', () => {
  const base = [file('src/a.js', 'old')], candidate = [file('src/a.js', 'new')];
  const delta = changes(base, candidate, route); assert.deepEqual(apply(base, delta, route), candidate);
  assert.throws(() => changes(base, base, route));
  for (const p of ['.github/workflows/a.yml','.pi/settings.json','src/.env','src/AGENTS.md','src/auth.json','README.md']) assert.throws(() => changes([], [file(p, 'x')], route));
  for (const bad of [[{ ...file('src/a','a'), mode: '120000' }], [file('src/a','a'),file('src/a','b')], [{ ...file('src/a','a'), content: '!!!' }], [file('src/a','a'), file('src/a/b','b')], [file('src/a','x'.repeat(256001))]]) assert.throws(() => files(bad));
});
test('materialization and host diff reject symlink and mode escapes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'issue-test-'));
  try { const ws = join(root, 'w'); await materialize(ws, [file('src/a','x')]); await symlink('/etc/passwd', join(ws,'escape')); await assert.rejects(collect(ws), /symlink/); }
  finally { await rm(root,{ recursive:true, force:true }); }
});
function apiFixture() {
  const state = { issue: { title: 'Synthetic task', body: 'Fix arithmetic', state: 'open', updated_at: 'v1', labels: [{ name: 'pi:implement' }, { name: route.label }] }, permission: 'write', targetPermission: 'write', base: 'a'.repeat(40), sourceVisibility: 'public', targetVisibility: 'public', sourceID: 101, targetID: 202, defaultBranch: 'main', config };
  const calls = [];
  const source = { async role(repository, actor) { calls.push(['role',repository,actor]); assert.equal(state.permission, 'write'); return 303; }, async head() { return 'b'.repeat(40); }, async call(p) {
    calls.push(p); if (p.includes('/contents/')) return { type:'file', encoding:'base64', size: 100, sha:'c'.repeat(40), content:Buffer.from(JSON.stringify(state.config)).toString('base64') };
    if (p.includes('/issues/')) return state.issue; return { id: state.sourceID, full_name: route.source, default_branch:state.defaultBranch, visibility:state.sourceVisibility };
  } };
  const target = { async role() { assert.equal(state.targetPermission,'write'); return 303; }, async head() { return state.base; }, async call() { return { id: state.targetID, full_name: route.target, visibility: state.targetVisibility }; } };
  return {state,source,target,calls};
}
async function publicationFixture(mode) {
  const f=apiFixture(), a={...await targetAssignment(f.target,await selection(f.source)),binding:binding()};
  const assets=[file('logo.bin',Buffer.from([0,255,128])),{...file('run.sh','#!/bin/sh\nexit 0\n'),mode:'100755'}];
  const base=[...assets,file('src/a','old')], candidate=[...assets,file('src/a','new')];
  const p={version:1,binding:a.binding,assignmentHash:hash(a),baselineHash:hash(base),changes:changes(base,candidate,route),candidateHash:hash(candidate),checks:[{index:0,exit:0,commandHash:hash(route.checks[0])}]};
  const writes=[]; f.target.snapshot=async()=>base;
  f.target.head=async(_repo,branch)=>branch==='main'?f.state.base:'f'.repeat(40);
  f.target.call=async(path,method='GET',body)=>{
    if(method==='POST') writes.push({path,body});
    if(path.endsWith('/pulls?state=open&per_page=100')) return mode==='existing-pr'?[{body:identity(a).marker,head:{repo:{id:202}}}]:mode==='fork-noise'?[{body:identity(a).marker,head:{ref:identity(a).branch,repo:{id:999,full_name:'outsider/fork'}}}]:[];
    if(path.includes('/git/matching-refs/')) return mode==='old-orphan'?[{ref:`refs/heads/${identity(a).prefix}old`,object:{sha:'e'.repeat(40)}}]:[];
    if(path.includes('/pulls?state=closed'))return[];
    if(path.includes('/git/ref/heads/')) {if(mode==='foreign-branch')return{};throw new Error('github-404');}
    if(path.endsWith('/git/refs')) {if(mode==='uncertain-ref')throw new Error('network-uncertain');return{};}
    if(path==='/graphql') {assert.equal(body.variables.input.expectedHeadOid,a.base);assert.equal(body.variables.input.fileChanges.additions[0].path,'src/a');if(mode==='head-race')return{errors:[{}]};return{data:{createCommitOnBranch:{commit:{oid:'f'.repeat(40)}}}};}
    if(path.includes('/commits/')) {if(mode==='stale-after-commit')f.state.base='e'.repeat(40);return{author:{login:mode==='foreign-author'?'human':'synthetic-app[bot]'},commit:{verification:{verified:mode!=='unsigned',reason:'valid'}}};}
    if(path.endsWith('/pulls'))return{number:42};
    if(path.endsWith('/pulls/42'))return{state:'open',draft:mode!=='readback-not-draft',user:{login:'synthetic-app[bot]'},head:{repo:{id:202,full_name:route.target},ref:identity(a).branch,sha:mode==='readback-head-race'?'e'.repeat(40):'f'.repeat(40)},base:{repo:{id:202},ref:'main',sha:a.base},body:writes.at(-1).body.body};
    return{id:f.state.targetID,full_name:route.target,visibility:'public'};
  };
  return{...f,a,base,p,writes};
}
test('publisher expectedHeadOid, App signature, inert draft PR; never retries/adopts',async()=>{
  const noise=await publicationFixture('fork-noise'); await publish(noise.source,noise.target,noise.a,noise.base,noise.p,'synthetic-app');
  const success=await publicationFixture('success');
  assert.equal((await publish(success.source,success.target,success.a,success.base,success.p,'synthetic-app')).number,42);
  const body=success.writes.at(-1).body;assert.equal(body.draft,true);assert.ok(!body.body.includes('Fix arithmetic'));assert.ok(body.body.includes('Fixes example/issue-hub#1'));
  for(const mode of ['existing-pr','foreign-branch','old-orphan','uncertain-ref','head-race','unsigned','foreign-author','stale-after-commit','readback-head-race','readback-not-draft']){
    const f=await publicationFixture(mode);await assert.rejects(publish(f.source,f.target,f.a,f.base,f.p,'synthetic-app'));
    assert.equal(f.writes.filter(w=>w.path.endsWith('/pulls')).length,mode.startsWith('readback-')?1:0);
    assert.ok(f.writes.filter(w=>w.path==='/graphql').length<=1);
    assert.ok(f.writes.filter(w=>w.path.endsWith('/git/refs')).length<=1);
  }
} );
const selection = source => select(source, { source: route.source, actor:'maintainer', number:1, configPath:'.github/issue-implementer.json' });
test('different rerunner is refused by native binding and real select before any source API access', async () => {
  const original = process.env.GITHUB_TRIGGERING_ACTOR;
  process.env.GITHUB_TRIGGERING_ACTOR = 'source-only';
  let calls = 0;
  const tripwire = new Proxy({}, { get() { return async () => { calls++; throw new Error('source-api-tripwire'); }; } });
  try {
    await assert.rejects(selection(tripwire), /cross-actor-rerun-refused/);
    assert.throws(() => binding(), /cross-actor-rerun-refused/);
    assert.equal(calls, 0);
  } finally { process.env.GITHUB_TRIGGERING_ACTOR = original; }
});
test('missing or malformed native actors fail closed before source API and publication', async () => {
  const f = await publicationFixture('success');
  const originals = { GITHUB_ACTOR: process.env.GITHUB_ACTOR, GITHUB_TRIGGERING_ACTOR: process.env.GITHUB_TRIGGERING_ACTOR };
  let calls = 0;
  const tripwire = new Proxy({}, { get() { return async () => { calls++; throw new Error('api-tripwire'); }; } });
  try {
    for (const [name, value] of [['GITHUB_TRIGGERING_ACTOR', undefined], ['GITHUB_TRIGGERING_ACTOR', ''], ['GITHUB_TRIGGERING_ACTOR', 'source-only'], ['GITHUB_TRIGGERING_ACTOR', 'bot[bot]'], ['GITHUB_TRIGGERING_ACTOR', 'bad/login'], ['GITHUB_ACTOR', '']]) {
      Object.assign(process.env, originals);
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
      assert.throws(() => binding(), /invalid-native-actor|cross-actor-rerun-refused/);
      await assert.rejects(selection(tripwire), /invalid-native-actor|cross-actor-rerun-refused/);
      await assert.rejects(targetAssignment(tripwire, f.a), /invalid-native-actor|cross-actor-rerun-refused/);
      await assert.rejects(publish(tripwire, tripwire, f.a, f.base, f.p, 'synthetic-app'), /invalid-native-actor|cross-actor-rerun-refused/);
      assert.equal(calls, 0);
      assert.equal(f.writes.length, 0);
    }
  } finally { Object.assign(process.env, originals); }
});
test('initial run and whole-pipeline same-actor rerun pass with a fresh attempt binding, not replayed proposals', async () => {
  const original = process.env.GITHUB_RUN_ATTEMPT;
  try {
    const first = await publicationFixture('success');
    assert.equal(first.a.triggeringActor, 'maintainer');
    assert.equal(first.a.binding.triggeringActor, 'maintainer');
    assert.equal((await publish(first.source, first.target, first.a, first.base, first.p, 'synthetic-app')).number, 42);
    process.env.GITHUB_RUN_ATTEMPT = '2';
    const rerun = await publicationFixture('success');
    assert.equal(rerun.a.binding.attempt, '2');
    assert.notEqual(hash(first.a.binding), hash(rerun.a.binding));
    assert.throws(() => validateProposal(rerun.a, rerun.base, first.p), /unbound-proposal/);
    assert.equal((await publish(rerun.source, rerun.target, rerun.a, rerun.base, rerun.p, 'synthetic-app')).number, 42);
    rerun.state.targetPermission = 'read';
    await assert.rejects(revalidate(rerun.source, rerun.target, rerun.a));
  } finally { process.env.GITHUB_RUN_ATTEMPT = original; }
});
test('source role and routing precede target access; target actor and visibility gates', async () => {
  const {state,source,target,calls} = apiFixture(); const s = await selection(source); assert.equal(calls[0][0],'role');
  state.targetPermission='read'; await assert.rejects(targetAssignment(target,s)); state.targetPermission='write';
  state.sourceVisibility='private'; const privateSelection=await selection(source); await assert.rejects(targetAssignment(target,privateSelection), /private-to-public/);
  state.config={version:1,routes:[{...route,allow_public_target:true}]}; await targetAssignment(target,await selection(source));
});
test('stale label/body/config/base/permission fail closed', async () => {
  for (const mutate of [s=>s.issue.labels.pop(),s=>s.issue.body+='edit',s=>s.issue.state='closed',s=>s.issue.pull_request={},s=>s.base='d'.repeat(40),s=>s.permission='read',s=>s.targetPermission='read',s=>s.config={version:1,routes:[]}]) {
    const {state,source,target}=apiFixture(); const a=await targetAssignment(target,await selection(source)); mutate(state); await assert.rejects(revalidate(source,target,a));
  }
});
test('proposal checks and assignment/run/base binding are mandatory', async () => {
  const {source,target}=apiFixture(); const a={...await targetAssignment(target,await selection(source)),binding:binding()};
  const baseline=[file('src/a','old')], candidate=[file('src/a','new')];
  const p={version:1,binding:a.binding,assignmentHash:hash(a),baselineHash:hash(baseline),changes:changes(baseline,candidate,route),candidateHash:hash(candidate),checks:[{index:0,exit:0,commandHash:hash(route.checks[0])}]};
  validateProposal(a,baseline,p);
  for (const patch of [{binding:{run:'2'}},{assignmentHash:'bad'},{candidateHash:'bad'},{checks:[]},{checks:[{index:0,exit:1,commandHash:hash(route.checks[0])}]}]) assert.throws(()=>validateProposal(a,baseline,{...p,...patch}));
  assert.notEqual(identity(a).branch,identity({...a,base:'e'.repeat(40)}).branch);
});
test('all artifact visibility directions, boolean types, and refusal before snapshot', async () => {
  for (const sourceVisibility of ['public','private','internal']) for (const targetVisibility of ['public','private','internal']) {
    for (const audience of [undefined,false,true,'true',1,null]) for (const publicTarget of [undefined,false,true,'true',1,null]) {
      const f=apiFixture(); Object.assign(f.state,{sourceVisibility,targetVisibility});
      f.state.config={version:1,routes:[{...route,allow_target_artifacts_in_source:audience,allow_public_target:publicTarget}]};
      let snapshots=0; f.target.snapshot=async()=>{snapshots++;};
      const typed=[audience,publicTarget].every(v=>v===undefined||typeof v==='boolean');
      const ok=typed && !(sourceVisibility==='public'&&targetVisibility!=='public') && (targetVisibility==='public'||audience===true) && (sourceVisibility==='public'||targetVisibility!=='public'||publicTarget===true);
      const prepare=async()=>{const a=await targetAssignment(f.target,await selection(f.source));await f.target.snapshot(a.route.target,a.base);};
      if(ok){await prepare();assert.equal(snapshots,1);}else{await assert.rejects(prepare());assert.equal(snapshots,0);}
    }
  }
  for(const v of ['private','internal']) artifactPolicy(v,v,true,{});
  assert.throws(()=>artifactPolicy('unknown','private',false,{allow_target_artifacts_in_source:true}));
});
test('every exact visibility transition, repository replacement, canonical name, default branch and native identities are bound',async()=>{
  const vis=['public','private','internal'];
  for(const side of ['sourceVisibility','targetVisibility']) for(const from of vis) for(const to of vis.filter(v=>v!==from)){
    const f=apiFixture(); f.state.sourceVisibility='private'; f.state.targetVisibility='private';f.state[side]=from;
    if(f.state.sourceVisibility==='public'&&f.state.targetVisibility!=='public') f.state.targetVisibility='public';
    f.state.config={version:1,routes:[{...route,allow_public_target:true,allow_target_artifacts_in_source:true}]};
    const a=await targetAssignment(f.target,await selection(f.source));f.state[side]=to;await assert.rejects(revalidate(f.source,f.target,a));
  }
  for(const patch of [{sourceID:999},{targetID:999},{defaultBranch:'renamed'}]){
    const f=apiFixture(),a=await targetAssignment(f.target,await selection(f.source));Object.assign(f.state,patch);await assert.rejects(revalidate(f.source,f.target,a));
  }
  for(const patch of [{source_id:999},{target_id:999}]){
    const f=apiFixture();f.state.config={version:1,routes:[{...route,...patch}]};await assert.rejects((async()=>targetAssignment(f.target,await selection(f.source)))());
  }
  const replacement=apiFixture(), nativeID=process.env.GITHUB_REPOSITORY_ID;
  replacement.state.sourceID=999;process.env.GITHUB_REPOSITORY_ID='999';
  try{await assert.rejects(selection(replacement.source),/configured-source-id-mismatch/);}finally{process.env.GITHUB_REPOSITORY_ID=nativeID;}
  const renamed=apiFixture(),targetCall=renamed.target.call;renamed.target.call=async()=>({...await targetCall(),full_name:'example/renamed'});
  await assert.rejects(targetAssignment(renamed.target,await selection(renamed.source)),/repository-identity/);
  for(const name of ['GITHUB_REPOSITORY_ID','GITHUB_ACTOR_ID']){
    const original=process.env[name];process.env[name]='999';try{await assert.rejects(selection(apiFixture().source));}finally{process.env[name]=original;}
  }
  const f=apiFixture(),original=f.source.call;f.source.call=async p=>{const r=await original(p);return p===`/repos/${route.source}`?{...r,full_name:'example/replaced'}:r;};await assert.rejects(selection(f.source));
});
test('unchanged binary and executable baseline survives materialize/collect/delta; changes fail closed',async()=>{
  const root=await mkdtemp(join(tmpdir(),'mixed-baseline-'));
  const base=[file('logo.bin',Buffer.from([0,255,128])),{...file('run.sh','#!/bin/sh\nexit 0\n'),mode:'100755'},file('src/a','old')];
  try{
    const ws=join(root,'w');await materialize(ws,base);assert.deepEqual(await collect(ws,base),base);
    await writeFile(join(ws,'src/a'),'new');const candidate=await collect(ws,base);const delta=changes(base,candidate,route);assert.equal(delta.length,1);assert.deepEqual(apply(base,delta,route),candidate);
    for(const bad of [{...file('src/a','new'),mode:'100755'},file('src/a',Buffer.from([0xff,0xfe])),file('src/a','\0')]) assert.throws(()=>changes([file('src/a','old')],[bad],route),/unsupported-change/);
    for(const mode of ['120000','160000','100600'])assert.throws(()=>files([{...file('src/a','x'),mode}]));
    assert.throws(()=>files([{...file('src/a','x'),content:'/x=='}]));
  }finally{await rm(root,{recursive:true,force:true});}
});
test('snapshot refuses credential paths, symlink/submodule, unsupported mode, malformed blob',async()=>{
  for(const entry of [{type:'blob',mode:'120000'},{type:'commit',mode:'160000'},{type:'blob',mode:'100600'},{type:'blob',mode:'100644',path:'.env'}]){
    const api=new GitHub('dummy-token');let blobs=0;api.call=async()=>({tree:[{path:'src/a',size:1,sha:'a'.repeat(40),...entry}]});api.blob=async()=>{blobs++;return Buffer.from('x');};await assert.rejects(api.snapshot(route.target,'a'.repeat(40)));assert.equal(blobs,0);
  }
  const api=new GitHub('dummy-token');api.call=async()=>({encoding:'base64',size:3,content:'!!!!'});await assert.rejects(api.blob(route.target,'a'.repeat(40)));
});
test('known credential precheck covers assignment/task/profiles/decoded binary before execution',()=>{
  const key='dummy-only-secret';
  for(const values of [{task:{body:key}}, {route:{setup:[`printf ${key} > marker`]}},{route:{checks:[key]}},{profile:{value:key}}, {task:{body:'quoted-"'+key}}]) assert.throws(()=>credentialPrecheck(values,[],[key]),/known-credential/);
  assert.throws(()=>credentialPrecheck({},[file('logo.bin',Buffer.from('\0'+key))],[key]),/known-credential/);
  credentialPrecheck({task:'safe'},[file('src/a','safe')],[key]);
});
