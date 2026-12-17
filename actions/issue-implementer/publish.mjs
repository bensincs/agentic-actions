import { need, hash, apply } from './contracts.mjs';
import { revalidate } from './github.mjs';

export function identity(a) {
  const key = hash({ source: a.sourceID, number: a.number, target: a.targetID }).slice(0, 24);
  return { marker: `<!-- issue-implementer:v1:${key} -->`, prefix: `pi/issue-${key}-`, branch: `pi/issue-${key}-${a.base.slice(0, 16)}` };
}
export function validateProposal(a, baseline, p) {
  need(p?.version === 1 && hash(p.binding) === hash(a.binding) && p.assignmentHash === hash(a) && p.baselineHash === hash(baseline), 'unbound-proposal');
  const candidate = apply(baseline, p.changes, a.route);
  need(p.candidateHash === hash(candidate), 'candidate-hash-mismatch');
  need(Array.isArray(p.checks) && p.checks.length === a.route.checks.length && p.checks.length > 0, 'unverified-proposal');
  p.checks.forEach((c, i) => need(c.index === i && c.exit === 0 && c.commandHash === hash(a.route.checks[i]), 'failed-or-unbound-check'));
  return candidate;
}
export async function publish(sourceAPI, targetAPI, a, baseline, proposal, appSlug) {
  validateProposal(a, baseline, proposal);
  need(/^[a-z0-9][a-z0-9-]{0,99}$/.test(appSlug), 'invalid-app-slug');
  await revalidate(sourceAPI, targetAPI, a);
  // Re-fetch baseline from immutable target base; never trust a model-origin baseline.
  need(hash(await targetAPI.snapshot(a.route.target, a.base)) === hash(baseline), 'baseline-mismatch');
  const { marker, branch, prefix } = identity(a), target = a.route.target;
  const prs = await targetAPI.call(`/repos/${target}/pulls?state=open&per_page=100`);
  need(prs.length < 100, 'too-many-open-prs');
  need(!prs.some(p => p.head?.repo?.id === a.targetID && (p.head?.ref === branch || p.body?.includes(marker))), 'owned-or-conflicting-pr-exists');
  const refs = await targetAPI.call(`/repos/${target}/git/matching-refs/heads/${prefix}`);
  need(Array.isArray(refs) && refs.length < 100, 'too-many-owned-cycle-refs');
  for (const ref of refs) {
    need(ref.ref.startsWith(`refs/heads/${prefix}`), 'foreign-ref-response');
    const oldBranch = ref.ref.slice('refs/heads/'.length);
    need(oldBranch !== branch, 'branch-exists');
    const history = await targetAPI.call(`/repos/${target}/pulls?state=closed&per_page=100&head=${encodeURIComponent(`${target.split('/')[0]}:${oldBranch}`)}`);
    need(history.length < 100 && history.some(pr => pr.merged_at && pr.user?.login === `${appSlug}[bot]` && pr.body?.includes(marker) && pr.head?.ref === oldBranch && pr.head?.sha === ref.object?.sha && pr.head?.repo?.id === a.targetID && pr.head?.repo?.full_name === target), 'unmerged-or-foreign-cycle-branch');
  }
  // Never adopt any existing branch, even apparently owned or orphaned ones.
  try { await targetAPI.call(`/repos/${target}/git/ref/heads/${branch}`); throw new Error('branch-exists'); }
  catch (e) { need(e.message === 'github-404', 'branch-exists-or-unknown'); }
  await revalidate(sourceAPI, targetAPI, a);
  await targetAPI.call(`/repos/${target}/git/refs`, 'POST', { ref: `refs/heads/${branch}`, sha: a.base });
  const additions = proposal.changes.filter(f => !f.delete).map(f => ({ path: f.path, contents: f.content }));
  const deletions = proposal.changes.filter(f => f.delete).map(f => ({ path: f.path }));
  // No author override: GitHub authenticates/signs the official App bot commit.
  const data = await targetAPI.call('/graphql', 'POST', { query: `mutation($input:CreateCommitOnBranchInput!){createCommitOnBranch(input:$input){commit{oid}}}`,
    variables: { input: { branch: { repositoryNameWithOwner: target, branchName: branch }, expectedHeadOid: a.base,
      message: { headline: 'Implement reviewed issue assignment', body: `${marker}\nCandidate SHA256: ${proposal.candidateHash}` }, fileChanges: { additions, deletions } } } });
  need(!data.errors && data.data?.createCommitOnBranch?.commit?.oid, 'commit-write-uncertain');
  const oid = data.data.createCommitOnBranch.commit.oid;
  const commit = await targetAPI.call(`/repos/${target}/commits/${oid}`);
  need(commit.author?.login === `${appSlug}[bot]` && commit.commit?.verification?.verified === true && commit.commit.verification.reason === 'valid', 'app-signature-unverified');
  need((await targetAPI.head(target, branch)) === oid, 'proposal-branch-advanced');
  // Detect stale issue/base after write; leave an orphan, never create a stale PR.
  await revalidate(sourceAPI, targetAPI, a);
  const body = `${marker}\nAutomated candidate. Human review required; passing checks do not prove task completeness.\n\nSource: https://github.com/${a.source}/issues/${a.number}\nCandidate commit: ${oid}\nCandidate SHA256: ${proposal.candidateHash}\nChecks: ${proposal.checks.map(c => `check-${c.index + 1}: passed`).join(', ')}\n\nFixes ${a.source}#${a.number}`;
  const pr = await targetAPI.call(`/repos/${target}/pulls`, 'POST', { title: `Implement issue #${a.number}`, head: branch, base: a.route.branch, body, draft: true, maintainer_can_modify: false });
  need(pr.number, 'pr-write-uncertain');
  // Independent readback: an external branch advance is not verified success.
  const final = await targetAPI.call(`/repos/${target}/pulls/${pr.number}`);
  need(final.state === 'open' && final.draft === true && final.user?.login === `${appSlug}[bot]` &&
    final.head?.repo?.id === a.targetID && final.head?.repo?.full_name === target && final.head?.ref === branch && final.head?.sha === oid &&
    final.base?.repo?.id === a.targetID && final.base?.ref === a.route.branch && final.base?.sha === a.base &&
    final.body === body && final.body.includes(marker) && final.body.includes(`Candidate commit: ${oid}`), 'pr-readback-unverified');
  need((await targetAPI.head(target, branch)) === oid, 'proposal-branch-advanced');
  return { status: 'draft-pr-created', number: pr.number, commit: oid };
}
