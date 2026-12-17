import { need, repo, sha, hash, files, pathName, routeConfig, nativeActors } from './contracts.mjs';

// Fixed public GitHub API origin. No redirects, retries, or provider diagnostics.
export class GitHub {
  constructor(token) { need(typeof token === 'string' && token.length > 0, 'missing-github-token'); this.token = token; }
  async call(path, method = 'GET', body) {
    need(path.startsWith('/') && !path.includes('://'), 'invalid-api-path');
    const response = await fetch(`https://api.github.com${path}`, { method, redirect: 'error', signal: AbortSignal.timeout(30000), headers: {
      Authorization: `Bearer ${this.token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json',
    }, body: body === undefined ? undefined : JSON.stringify(body) });
    need(response.ok, `github-${response.status}`);
    const chunks = []; let size = 0;
    for await (const chunk of response.body) { size += chunk.length; if (size > 8_000_000) { await response.body.cancel().catch(() => {}); throw new Error('api-response-too-large'); } chunks.push(chunk); }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }
  async role(repository, actor) {
    repo(repository); need(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(actor), 'invalid-actor');
    const user = await this.call(`/users/${actor}`); need(user.type === 'User' && user.login === actor, 'human-required');
    const p = await this.call(`/repos/${repository}/collaborators/${actor}/permission`);
    need(['write', 'maintain', 'admin'].includes(p.permission), 'actor-write-required');
    need(Number.isSafeInteger(user.id) && user.id > 0, 'invalid-actor-id'); return user.id;
  }
  async head(repository, branch) {
    const c = await this.call(`/repos/${repo(repository)}/commits/${encodeURIComponent(branch)}`); need(sha(c.sha), 'invalid-head'); return c.sha;
  }
  async blob(repository, id) {
    need(sha(id), 'invalid-blob'); const b = await this.call(`/repos/${repo(repository)}/git/blobs/${id}`);
    need(b.encoding === 'base64' && b.size <= 256000, 'unsupported-blob');
    need(typeof b.content === 'string', 'invalid-blob');
    const encoded = b.content.replace(/\s/g, '');
    const content = Buffer.from(encoded, 'base64'); need(content.length === b.size && content.toString('base64') === encoded, 'invalid-blob'); return content;
  }
  async snapshot(repository, commit) {
    need(sha(commit), 'invalid-base');
    const tree = await this.call(`/repos/${repo(repository)}/git/trees/${commit}?recursive=1`);
    need(!tree.truncated && tree.tree.length <= 2000, 'unsupported-tree');
    const entries = tree.tree.filter(e => e.type !== 'tree'); need(entries.length <= 1500, 'too-many-files');
    const out = []; let total = 0;
    for (const e of entries) {
      need(e.type === 'blob' && ['100644', '100755'].includes(e.mode) && e.size <= 256000, 'unsupported-target-file');
      pathName(e.path);
      need(!e.path.split('/').some(p => /^(?:\.git|\.ssh|\.aws|\.azure|\.docker|\.config|models\.json|settings\.json|\.bashrc|\.bash_profile|\.zshrc|\.npmrc|\.netrc|\.gitconfig|\.pi|\.claude|\.codex|\.env(?:\..*)?|auth\.json|credentials.*|.*\.(?:pem|key|p12))$/i.test(p)), 'credential-path-in-baseline');
      const b = await this.blob(repository, e.sha); total += b.length; need(total <= 4_000_000, 'snapshot-too-large'); out.push({ path: e.path, mode: e.mode, content: b.toString('base64'), hash: hash(b) });
    }
    return files(out.sort((a,b) => a.path.localeCompare(b.path)));
  }
}

function repositoryIdentity(metadata, name) {
  need(Number.isSafeInteger(metadata.id) && metadata.id > 0 && metadata.full_name === name && ['public', 'private', 'internal'].includes(metadata.visibility), 'invalid-repository-identity');
}
export function artifactPolicy(source, target, same, route) {
  need(['public', 'private', 'internal'].includes(source) && ['public', 'private', 'internal'].includes(target), 'invalid-visibility');
  for (const flag of ['allow_public_target', 'allow_target_artifacts_in_source']) need(route[flag] === undefined || typeof route[flag] === 'boolean', 'invalid-visibility-policy');
  need(!(source === 'public' && target !== 'public'), 'public-source-nonpublic-target-refused');
  need(target === 'public' || same || route.allow_target_artifacts_in_source === true, 'source-artifact-audience-not-authorized');
  need(source === 'public' || target !== 'public' || route.allow_public_target === true, 'private-to-public-refused');
}
export async function select(sourceAPI, { source, actor, number, configPath }) {
  const { triggeringActor } = nativeActors();
  repo(source); need(Number.isSafeInteger(number) && number > 0, 'invalid-issue');
  need(configPath === '.github/issue-implementer.json', 'fixed-config-path-required');
  need(source === process.env.GITHUB_REPOSITORY && actor === process.env.GITHUB_ACTOR, 'native-identity-mismatch');
  const actorID = await sourceAPI.role(source, actor);
  need(String(actorID) === process.env.GITHUB_ACTOR_ID, 'native-actor-mismatch');
  const metadata = await sourceAPI.call(`/repos/${source}`);
  repositoryIdentity(metadata, source);
  need(String(metadata.id) === process.env.GITHUB_REPOSITORY_ID, 'native-source-mismatch');
  need(typeof metadata.default_branch === 'string' && metadata.default_branch.length > 0, 'invalid-default-branch');
  const configCommit = await sourceAPI.head(source, metadata.default_branch);
  const c = await sourceAPI.call(`/repos/${source}/contents/${configPath}?ref=${configCommit}`);
  need(c.type === 'file' && c.encoding === 'base64' && c.size <= 64000, 'invalid-config');
  const config = JSON.parse(Buffer.from(c.content.replace(/\s/g,''), 'base64').toString('utf8'));
  const issue = await sourceAPI.call(`/repos/${source}/issues/${number}`);
  need(issue.state === 'open' && !issue.pull_request && !issue.locked && issue.labels.some(l => l.name === 'pi:implement'), 'issue-not-eligible');
  need(typeof issue.body === 'string' || issue.body === null, 'invalid-issue');
  const task = { title: issue.title, body: issue.body || '' }; need(JSON.stringify(task).length <= 32000, 'issue-too-large');
  const route = routeConfig(config, source, issue.labels.map(l => l.name));
  need(metadata.id === route.source_id, 'configured-source-id-mismatch');
  return { version: 1, source, sourceID: metadata.id, sourceDefaultBranch: metadata.default_branch, actor, triggeringActor, actorID, number, configPath, configCommit, configBlob: c.sha,
    sourceVisibility: metadata.visibility, issueVersion: hash({ task, updated: issue.updated_at, labels: issue.labels.map(l => l.name).sort() }), route, taskHash: hash(task) };
}
export async function targetAssignment(targetAPI, selection) {
  const { actor, triggeringActor } = nativeActors();
  need(selection.actor === actor && selection.triggeringActor === triggeringActor, 'native-identity-mismatch');
  const { route } = selection;
  need(await targetAPI.role(route.target, selection.actor) === selection.actorID, 'target-actor-mismatch');
  const target = await targetAPI.call(`/repos/${route.target}`);
  repositoryIdentity(target, route.target);
  need(target.id === route.target_id, 'configured-target-id-mismatch');
  artifactPolicy(selection.sourceVisibility, target.visibility, selection.sourceID === target.id, route);
  const base = await targetAPI.head(route.target, route.branch);
  return { ...selection, targetID: target.id, targetVisibility: target.visibility, base };
}
export async function revalidate(sourceAPI, targetAPI, assignment) {
  const fresh = await select(sourceAPI, assignment);
  need(hash(fresh) === hash(Object.fromEntries(Object.keys(fresh).map(k => [k, assignment[k]]))), 'stale-source');
  const target = await targetAssignment(targetAPI, fresh);
  need(target.base === assignment.base && target.targetID === assignment.targetID && target.targetVisibility === assignment.targetVisibility, 'stale-target');
}
