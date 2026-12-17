# Cross-repository labelled-issue implementer (bounded MVP)

**Not activated.** No source caller, App installation, credentials, or real route is supplied here. GitHub-hosted Docker verification and owner review are required before use. Draft Project board items are not issues; ordinary issues shown in Projects work through an opted-in source repository caller.

## Trust and phases

Use the immutable-pinned `.github/workflows/implement-issue.yml` reusable workflow. Do not use the core entrypoint as a substitute for its job isolation.

1. **Prepare:** native source `GITHUB_TOKEN` reads source issues/contents. Select exactly one reviewed default-branch route and verify the triggering human's source write/maintain/admin role **before** minting a target token. The official `actions/create-github-app-token` action receives one validated owner and one repository, explicitly `contents: read`, `pull-requests: read`. Verify the same human's target role and visibility policy. Capture immutable target base and bounded REST file snapshot. No target code executes.
2. **Code:** no App private key or target token. Native source read token fetches task text in memory, checks its prepared hash, and never puts it in artifacts. A host-only provider key goes through Pi SDK 1.10.0 `ModelRuntime.setRuntimeApiKey`. Empty resource loader, fresh empty control cwd, in-memory settings/session, retries/compaction disabled. No built-in tools: `docker_bash` is the exact asserted active allowlist. It implements all reads/edits/writes/commands inside Docker. Model summaries are discarded. Stop/remove the coding container before deriving changes. Reconstruct the exact candidate from baseline plus allowed changes; run reviewed setup/check commands in a new container/workspace, with no agent caches. Hash-check candidate files after verification.
3. **Publish:** no provider key or target execution. Re-fetch source actor, issue/body version/labels, reviewed config/default-branch commit, target actor, visibility and base. Re-download immutable artifacts from this run/attempt, revalidate contracts, re-fetch baseline. Mint a new single-target App contents/PR write token. Create a new branch only; GraphQL `createCommitOnBranch` uses `expectedHeadOid`. Require GitHub's valid verified signature and official minter `app-slug[bot]` author before creating a draft PR. No copied bot identity, git author override, PAT, force/reset/delete, issue-close API, approval, merge or deployment.

The App private key's trust domain is **larger than action routing**: anyone who can directly obtain it can bypass route selection and mint other installation-scoped tokens. Install the App only on approved target repositories. Restrict source secret access; use a protected default-branch GitHub environment with appropriate reviewers/branch restrictions. Never expose the key to pull-request code or arbitrary callers. Different target owners require installations of that App in those explicitly routed owners. Source/target owners and App setup must be chosen by the owner before live activation. App scope is not `repo.permissions.push`; there is no such preflight.

## Reviewed source configuration

Commit `.github/issue-implementer.json` to the **source repository default branch** after review. This is data, never issue-controlled. Changing that branch commit while work is running blocks publication, even for an unrelated commit. Example (replace the digest and provider endpoint/model with owner-approved values):

```json
{
  "version": 1,
  "routes": [{
    "source": "example/issue-hub",
    "label": "target:service",
    "target": "example/service",
    "branch": "main",
    "image": "registry.example/approved-node@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "allow": ["src/", "test/", "package.json", "package-lock.json"],
    "setup": [],
    "checks": ["node --test"],
    "network": "none",
    "allow_public_target": false,
    "provider": {
      "api": "openai-completions",
      "baseUrl": "https://provider.example/v1",
      "model": "owner-approved-model"
    }
  }]
}
```

A maintainer adds `target:service` and then `pi:implement`. Exactly one matching configured route is required. The human triggering that label event must currently have write, maintain or admin in both repositories. Bot users, closed/locked issues, PRs, no route, multiple routes and stale assignments block. Do not derive target, image, commands or permissions from issue text, repository guidance, or Project fields. Explicit `allow_public_target: true` is required for private-source to public-target routing; raw issue text is never mirrored in PR bodies.

Opt-in source caller example (not an active library workflow; replace `WRAPPER_COMMIT_SHA` with the reviewed immutable wrapper commit):

```yaml
name: Implement labelled issue
on:
  issues:
    types: [labeled]
permissions:
  contents: read
  issues: read
jobs:
  implement:
    if: github.event.label.name == 'pi:implement'
    uses: bensincs/agentic-actions/.github/workflows/implement-issue.yml@WRAPPER_COMMIT_SHA
    with:
      environment: issue-implementer
    secrets:
      app-client-id: ${{ secrets.ISSUE_APP_CLIENT_ID }}
      app-private-key: ${{ secrets.ISSUE_APP_PRIVATE_KEY }}
      provider-key: ${{ secrets.ISSUE_PROVIDER_KEY }}
```

Configure the protected `issue-implementer` environment in the source. Never use `secrets: inherit`. The reusable workflow has no issue hook of its own. It accepts only actual `pi:implement` label events on the source default branch.

## Contracts and artifacts

All JSON is version 1 and fixed-name; no tar extraction or patch application. Immutable upload IDs flow directly through job outputs into download `artifact-ids`, not artifact names or model-provided IDs. Artifacts expire after one day. Run and attempt are also validated in JSON.

- `assignment.json`: source/actor/number, config path/commit/blob, issue/task hashes, explicit route, source/target visibility, target base, run/attempt binding. **No task text.**
- `baseline.json`: sorted bounded `{path, mode:"100644", content:<canonical base64>, hash:<SHA256 bytes>}` files from immutable base.
- `proposal.json`: assignment/baseline hashes, binding, canonical bounded file additions/replacements or `{path,delete:true}`, candidate hash, one `{index,commandHash,exit:0}` result for each reviewed check. No command output, summaries, transcripts, provider diagnostics, SDK cache, or credentials.

The model cannot access these host-side artifacts. The publisher validates all paths/hashes/modes/bounds again and derives the candidate independently. Known credential values are refused in outbound files. Sensitive credential paths are refused in the snapshot; this is **not** a general secret scanner. Owners must not route repositories containing committed secrets. Failure output is deliberately inert.

## Sandbox and bounds

Linux GitHub-hosted runner with preinstalled `/usr/bin/docker`; never install/restart a daemon. The reviewed digest-pinned image must contain `/bin/bash`, `/bin/sleep`, `/usr/bin/env` and the explicitly required runtime/check tools. Unsupported runtimes fail rather than falling back to host execution. Images are owner-trusted, not selected by the model.

Containers use the nonroot runner uid/gid, read-only rootfs, dropped capabilities, no-new-privileges, no IPC, 1 CPU/1 GiB RAM/64 PIDs, file-size/fd limits and 128 MiB noexec tmpfs. The sole bind mount is the workspace, never host HOME/proc, socket, credentials or control directory. Docker runs via fixed executable/argv and a clean child environment, never a host shell. Commands use an empty container environment. Coding/check network is always `none`. Only explicit reviewed `network:"setup"` enables bridge networking for a separate, bounded setup container with no credentials. Dependency downloads must be public/anonymous. No submodules/LFS, executable modes, binary/non-UTF8 files, symlinks or hardlinks are supported.

Limits: 1,500 text files, 256 KB/file, 4 MB baseline/candidate, 40 changed files/512 KB changed content, 32 KB issue task, 12 model calls, 50 tool calls, 5 minutes model wall time, 60 seconds/tool or reviewed command, 64 KB combined command output, at most 10 setup and 10 check commands. Job timeout is an additional outer bound. Timeouts/output overflow kill the entire owned container. Cleanup targets only exact generated names; cleanup failure blocks host diff. No automatic provider/write retries.

Root-level `node_modules`, `dist`, `build`, `coverage`, `.cache` are ignored **only when absent from the tracked baseline**. They never enter a candidate. Fresh verification starts without them, so hidden agent-only dependencies cannot satisfy checks. Other generated files are subject to ordinary bounds and allowlist rules. `.git`, `.github`, global agent/credential configuration paths, and sensitive files cannot be changed even through a broad allowlist.

## Ownership, failure and limits

One deterministic issue/route marker and base-specific branch; any existing matching open PR or existing branch blocks rather than adopting it. This conservative MVP does not update existing PRs or recover orphans. Human/foreign branches, closed-PR reopening, ambiguous write results, and expected-head races never trigger retries. After reviewed merge/reopened issue, a new base permits a new cycle. A failed/uncertain publisher may leave a branch or commit; a human must inspect it. This is not global atomic uniqueness across external writers.

GitHub cannot atomically transact issue/config/target-base reads with PR creation. Revalidation occurs immediately before writes and again after commit, before PR creation; a concurrent edit in the final API race window remains possible. **Strict zero-race stale-PR prevention is not provided.** Passing tests do not establish issue completeness or semantic test quality. Human review remains mandatory. The controlled `Fixes example/issue-hub#N` line leaves an issue open until reviewed PR merge under GitHub's cross-repository closing rules.

No local Docker evidence is claimed. Run the new CI job with `REQUIRE_DOCKER=1`: it must actually run Docker, a fake OpenAI-compatible streaming provider, the real SDK tool loop, a synthetic code fix, fresh checks, host file/env canaries, and container timeout cleanup. Local tests also exercise both real SDK OpenAI and Anthropic transports with dummy keys and loopback servers. These tests are not live GitHub App/publication or real-model verification.
