import { need, repo, sha, hash, files, pathName, routeConfig } from './contracts.mjs';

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
  }
  async head(repository, branch) {
    const c = await this.call(`/repos/${repo(repository)}/commits/${encodeURIComponent(branch)}`); need(sha(c.sha), 'invalid-head'); return c.sha;
  }
  async blob(repository, id) {
    need(sha(id), 'invalid-blob'); const b = await this.call(`/repos/${repo(repository)}/git/blobs/${id}`);
    need(b.encoding === 'base64' && b.size <= 256000, 'unsupported-blob');
    const content = Buffer.from(b.content.replace(/\s/g, ''), 'base64'); need(content.length === b.size, 'invalid-blob'); return content;
  }
  async snapshot(repository, commit) {
    need(sha(commit), 'invalid-base');
    const tree = await this.call(`/repos/${repo(repository)}/git/trees/${commit}?recursive=1`);
    need(!tree.truncated && tree.tree.length <= 2000, 'unsupported-tree');
    const entries = tree.tree.filter(e => e.type !== 'tree'); need(entries.length <= 1500, 'too-many-files');
    const out = []; let total = 0;
    for (const e of entries) {
      need(e.type === 'blob' && e.mode === '100644' && e.size <= 256000, 'unsupported-target-file');
      pathName(e.path);
      need(!e.path.split('/').some(p => /^(?:\.git|\.ssh|\.aws|\.azure|\.docker|\.npmrc|\.netrc|\.gitconfig|\.pi|\.claude|\.codex|\.env(?:\..*)?|auth\.json|credentials.*|.*\.(?:pem|key|p12))$/i.test(p)), 'credential-path-in-baseline');
      const b = await this.blob(repository, e.sha); total += b.length; need(total <= 4_000_000, 'snapshot-too-large'); out.push({ path: e.path, mode: e.mode, content: b.toString('base64'), hash: hash(b) });
    }
    return files(out.sort((a,b) => a.path.localeCompare(b.path)));
  }
}

export async function select(sourceAPI, { source, actor, number, configPath }) {
  repo(source); need(Number.isSafeInteger(number) && number > 0, 'invalid-issue');
  need(configPath === '.github/issue-implementer.json', 'fixed-config-path-required');
  await sourceAPI.role(source, actor);
  const metadata = await sourceAPI.call(`/repos/${source}`);
  const configCommit = await sourceAPI.head(source, metadata.default_branch);
  const c = await sourceAPI.call(`/repos/${source}/contents/${configPath}?ref=${configCommit}`);
  need(c.type === 'file' && c.encoding === 'base64' && c.size <= 64000, 'invalid-config');
  const config = JSON.parse(Buffer.from(c.content.replace(/\s/g,''), 'base64').toString('utf8'));
  const issue = await sourceAPI.call(`/repos/${source}/issues/${number}`);
  need(issue.state === 'open' && !issue.pull_request && !issue.locked && issue.labels.some(l => l.name === 'pi:implement'), 'issue-not-eligible');
  need(typeof issue.body === 'string' || issue.body === null, 'invalid-issue');
  const task = { title: issue.title, body: issue.body || '' }; need(JSON.stringify(task).length <= 32000, 'issue-too-large');
  const route = routeConfig(config, source, issue.labels.map(l => l.name));
  return { version: 1, source, actor, number, configPath, configCommit, configBlob: c.sha,
    sourcePrivate: metadata.private, issueVersion: hash({ task, updated: issue.updated_at, labels: issue.labels.map(l => l.name).sort() }), route, taskHash: hash(task) };
}
export async function targetAssignment(targetAPI, selection) {
  const { route } = selection; await targetAPI.role(route.target, selection.actor);
  const target = await targetAPI.call(`/repos/${route.target}`);
  need(!(selection.sourcePrivate && !target.private) || route.allow_public_target === true, 'private-to-public-refused');
  const base = await targetAPI.head(route.target, route.branch);
  return { ...selection, targetPrivate: target.private, base };
}
export async function revalidate(sourceAPI, targetAPI, assignment) {
  const fresh = await select(sourceAPI, assignment);
  need(hash(fresh) === hash(Object.fromEntries(Object.keys(fresh).map(k => [k, assignment[k]]))), 'stale-source');
  const target = await targetAssignment(targetAPI, fresh);
  need(target.base === assignment.base && target.targetPrivate === assignment.targetPrivate, 'stale-target');
}
