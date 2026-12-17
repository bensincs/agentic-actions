# Cross-repository labelled-issue implementer (bounded MVP)

**Not activated.** No source caller, App installation, credentials, or real route is supplied here. GitHub-hosted Docker verification and owner review are required before use. Draft Project board items are not issues; ordinary issues shown in Projects work through an opted-in source repository caller.

## Trust and phases

Use the immutable-pinned `.github/workflows/implement-issue.yml` reusable workflow. Do not use the core entrypoint as a substitute for its job isolation.

1. **Prepare:** native source `GITHUB_TOKEN` reads source issues/contents. Select exactly one reviewed default-branch route and verify the triggering human's source write/maintain/admin role **before** minting a target token. The official `actions/create-github-app-token` action receives one validated owner and one repository, explicitly `contents: read`, `pull-requests: read`. Verify the same human's target role and visibility policy. Capture immutable target base and bounded REST file snapshot. No target code executes.
2. **Code:** no App private key or target token. Native source read token fetches task text in memory, checks its prepared hash, and never puts it in artifacts. A host-only provider credential goes through Pi SDK 1.10.0 `ModelRuntime.setRuntimeApiKey` under the selected provider identity. Before materialization, setup, target execution or a provider prompt, exact known provider/source credentials are refused in assignment, task, baseline bytes and reviewed profiles/commands. Empty resource loader, fresh empty control cwd, in-memory settings/session, retries/compaction disabled. No built-in tools: `docker_bash` is the exact asserted active allowlist. It implements all reads/edits/writes/commands inside Docker. Model summaries are discarded. Stop/remove the coding container before deriving changes. Reconstruct the exact candidate from baseline plus allowed changes; run reviewed setup/check commands in a new container/workspace, with no agent caches. Hash-check candidate files after verification.
3. **Publish:** no provider key or target execution. Re-fetch source actor, issue/body version/labels, reviewed config/default-branch commit, target actor, visibility and base. Re-download immutable artifacts from this run/attempt, revalidate contracts, re-fetch baseline. Mint a new single-target App contents/PR write token. Create a new branch only; GraphQL `createCommitOnBranch` uses `expectedHeadOid`. Require GitHub's valid verified signature and official minter `app-slug[bot]` author before creating a draft PR. No copied bot identity, git author override, PAT, force/reset/delete, issue-close API, approval, merge or deployment.

The App private key's trust domain is **larger than action routing**: anyone who can directly obtain it can bypass route selection and mint other installation-scoped tokens. Install the App only on approved target repositories. Store the private key **only** as `ISSUE_APP_PRIVATE_KEY` in the protected source Environment, restricted to the protected default branch with appropriate reviewers. Protect that default branch and review workflow/config changes. Never create a repository/organization secret fallback containing that key: source write maintainers could otherwise exfiltrate it through a PR workflow without the Environment gate. Never expose the key to pull-request code or arbitrary callers. Different target owners require installations of that App in those explicitly routed owners. Source/target owners and App setup must be chosen by the owner before live activation. App scope is not `repo.permissions.push`; there is no such preflight.

**Activation prerequisite — target CI:** App-created **draft PRs can trigger other target-repository workflows before human review**. Draft status is not approval or a security barrier. App tokens do not get ordinary `GITHUB_TOKEN` workflow-recursion suppression. Before opting in, the owner must:

- Review target PR-triggered workflows, including `pull_request` and `pull_request_target`, and any downstream automation.
- Ensure unreviewed candidates cannot access production secrets, writable credentials or deployment capabilities without an appropriate human approval boundary. Do not execute candidate code in a privileged `pull_request_target` context.
- Keep workflow approval and merge manual; this action never approves workflows or PRs. Isolation of this action's jobs does not protect other target CI.

## Reviewed source configuration

Commit `.github/issue-implementer.json` to the **source repository default branch** after review. This is data, never issue-controlled. Changing that branch commit while work is running blocks publication, even for an unrelated commit. Example (replace the digest and provider endpoint/model with owner-approved values):

```json
{
  "version": 1,
  "routes": [{
    "source": "example/issue-hub",
    "source_id": 101,
    "label": "target:service",
    "target": "example/service",
    "target_id": 202,
    "branch": "main",
    "image": "registry.example/approved-node@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "allow": ["src/", "test/", "package.json", "package-lock.json"],
    "setup": [],
    "checks": ["node --test"],
    "network": "none",
    "allow_public_target": false,
    "allow_target_artifacts_in_source": false,
    "provider": {
      "kind": "openai-compatible",
      "api": "openai-completions",
      "baseUrl": "https://provider.example/v1",
      "model": "owner-approved-model"
    }
  }]
}
```

A maintainer adds `target:service` and then `pi:implement`. Exactly one matching configured route is required. The human triggering that label event must currently have write, maintain or admin in both repositories. Bot users, closed/locked issues, PRs, no route, multiple routes and stale assignments block. Do not derive target, image, commands or permissions from issue text, repository guidance, or Project fields. Numeric `source_id` and `target_id` must match canonical GitHub repository metadata; a reused repository name requires a reviewed ID update. Native source repository/actor IDs, canonical names, source default-branch name and exact `public`/`private`/`internal` visibility are bound and revalidated. Raw issue text is never mirrored in PR bodies.

**Re-run policy:** all cross-actor re-runs are refused. Native `GITHUB_TRIGGERING_ACTOR` and `GITHUB_ACTOR` must both be nonempty valid human logins and match exactly, before any phase can read artifacts or call an API. The prepare job also compares trusted `github.triggering_actor == github.actor`. [GitHub's contexts reference](https://docs.github.com/en/actions/reference/workflows-and-actions/contexts) states that `github.actor`/`actor_id` identify the original initiator, `github.triggering_actor` identifies the re-run initiator, and re-runs use the original actor's privileges. Original-actor authorization alone therefore cannot authorize a different re-run initiator. Even another authorized maintainer must remove and reapply `pi:implement` as a **fresh label event under their own identity**. The original actor may re-run the entire workflow with a new attempt; current roles, labels, issue body, config and base must still pass. Previous-attempt assignments/proposals cannot be replayed. Missing native triggering identity fails closed; no original-actor fallback. Native actor-ID checks still reject identity replacement/name reuse.

**Artifacts and workflow logs reside in the SOURCE repository, not the target.** Baseline and candidate artifacts contain target code. Public-source → private/internal-target is always refused, before any snapshot/blob fetch or upload. For a different repository with a nonpublic target, `allow_target_artifacts_in_source: true` explicitly acknowledges that **every source artifact/log reader is authorized to read target code**. Same private/internal labels, common ownership, or a label actor writing both repositories do not prove this. Review the real audience before enabling that boolean. Separately, nonpublic-source → public-target requires `allow_public_target: true`. Visibility transitions (including private ↔ internal) invalidate assignments.

Provider `kind` is exactly `openai-compatible` or `github-copilot`; both use `api: "openai-completions"` (Chat Completions only). The former selects only the dedicated `openai-provider-key` secret slot. Copilot selects only `copilot-provider-key`, registers the real SDK `github-copilot` identity, and uses its supported runtime API-key authentication and dynamic `X-Initiator`/`Openai-Intent` headers. Supply an owner-managed valid Copilot API runtime token and account-approved endpoint/model; this is not an App installation token or an automatic OAuth login/refresh service. The installed SDK's Copilot provider explicitly supports API-key credentials. Tokens stay on the host. There is no arbitrary secret-name selection or cross-provider key fallback. Live Copilot entitlement/token validity remains unverified. All provider HTTP requests, including SDK recovery calls, reject redirects and enforce received-stream byte caps. Optional reviewed `provider.reasoningEffort` is `none`, `minimal`, `low`, `medium`, or `high`; it uses the SDK's reasoning settings rather than inferring capabilities from issue text. Optional `provider.maxTokens` is 256–16384 (default 4096), still subject to response-byte/call/wall limits. The live Core42 `gpt-6-sol` coding test rejected omitted and `low` effort, but passed with explicit `reasoningEffort: "none"` and `maxTokens: 8192`. Use those settings for the tested route; other account/model endpoints must use their supported settings. The live test edited a public synthetic fixture and passed fresh-container checks; it did not use a real issue, App token, or cross-repository PR publication.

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
      app-client-id: ${{ vars.ISSUE_APP_CLIENT_ID }}
    secrets:
      ISSUE_APP_PRIVATE_KEY: ${{ secrets.ISSUE_APP_PRIVATE_KEY }}
      openai-provider-key: ${{ secrets.ISSUE_OPENAI_PROVIDER_KEY }}
      # Instead, for provider.kind: github-copilot:
      # copilot-provider-key: ${{ secrets.ISSUE_COPILOT_PROVIDER_KEY }}
```

Configure the protected `issue-implementer` Environment in the source and store `ISSUE_APP_PRIVATE_KEY` there only. Set the nonsecret repository variable `ISSUE_APP_CLIENT_ID`. The caller must explicitly pass the **same physical secret name**, even when it exists only in the Environment; secret names cannot contain hyphens. As documented in [GitHub's reusable workflow guide](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows), the called job declaring `environment` receives that Environment's same-name value. `required: true` checks that the caller passes the secret, **not** that it is nonempty; an absent/empty key cannot mint a token. Never use `secrets: inherit` or a repository/organization key fallback. Only prepare/publish declare the App Environment and reference the key; code declares neither and receives no App key value. The reusable workflow has no issue hook of its own. It accepts only actual `pi:implement` label events on the source default branch.

## Contracts and artifacts

All JSON is version 1 and fixed-name; no tar extraction or patch application. Immutable upload IDs flow directly through job outputs into download `artifact-ids`, not artifact names or model-provided IDs. Artifacts expire after one day. Run and attempt are also validated in JSON.

- `assignment.json`: source/actor/triggeringActor/number, config path/commit/blob, issue/task hashes, explicit route, source/target visibility, target base, native actor/triggeringActor/ID/run/attempt binding. **No task text.**
- `baseline.json`: sorted bounded `{path, mode:"100644"|"100755", content:<canonical base64>, hash:<SHA256 bytes>}` files from immutable base.
- `proposal.json`: assignment/baseline hashes, binding, canonical bounded file additions/replacements or `{path,delete:true}`, candidate hash, one `{index,commandHash,exit:0}` result for each reviewed check. No command output, summaries, transcripts, provider diagnostics, SDK cache, or credentials.

The model cannot access these host-side artifacts. It receives a separate credential-checked **controller policy** containing only reviewed allowed paths, exact setup/check commands, image/runtime/network constraints and immutable-file rules. No repository identities, App data or other assignment metadata is copied into that policy. It is supplied as trusted system constraints separately from untrusted issue task data; issue/repository text cannot grant permissions. Host path/check enforcement remains authoritative. The publisher validates all paths/hashes/modes/bounds again and derives the candidate independently. Known credential values are refused in outbound files. Sensitive credential paths are refused in the snapshot; this is **not** a general secret scanner. Owners must not route repositories containing committed secrets. Failure output is deliberately inert.

## Sandbox and bounds

Linux GitHub-hosted runner with preinstalled `/usr/bin/docker`; never install/restart a daemon. The reviewed digest-pinned image must contain `/bin/bash`, `/bin/sleep`, `/usr/bin/env` and the explicitly required runtime/check tools. Unsupported runtimes fail rather than falling back to host execution. Images are owner-trusted, not selected by the model.

Containers use the nonroot runner uid/gid, read-only rootfs, dropped capabilities, no-new-privileges, no IPC, 1 CPU/1 GiB RAM/64 PIDs, file-size/fd limits and 128 MiB noexec tmpfs. The sole bind mount is the workspace, never host HOME/proc, socket, credentials or control directory. Docker runs via fixed executable/argv and a clean child environment, never a host shell. Commands use an empty container environment. Coding/check network is always `none`. Only explicit reviewed `network:"setup"` enables **unrestricted bridge outbound networking**, not a registry/domain allowlist, for a separate, bounded setup container. Setup can execute dependency tools on candidate-controlled metadata **before PR review**, so it can exfiltrate confidential code. For confidential code, use offline/prebuilt dependencies or consciously approve that data-egress risk. No provided credentials enter any container; dependency downloads must be public/anonymous. Unchanged regular binary assets and executable (100755) files are preserved byte-for-byte and mode-for-mode through snapshot, candidate verification and publication baseline proof. Changes (including deletion or chmod) remain limited to non-executable regular UTF-8 without NUL bytes; binary/executable changes fail closed because GraphQL mode preservation is not verified. Symlinks, submodules, unsupported modes, LFS changes and hardlinks are unsupported. Credential-like snapshot paths always fail closed, even when unchanged. This is not full all-runtime repository support.

Limits: 1,500 regular files, 256 KB/file, 4 MB baseline/candidate, 40 changed files/512 KB changed content, 32 KB issue task, 12 model calls, 1 MB received/provider response and 4 MB aggregate (checked during streaming, including error bodies), 50 tool calls, 5 minutes model wall time, 60 seconds/tool or reviewed command, 64 KB combined command output, at most 10 setup and 10 check commands. Job timeout is an additional outer bound. Timeouts/output overflow kill the entire owned container. Cleanup targets only exact generated names; cleanup failure blocks host diff. No automatic provider/write retries. Only completed terminal `stop` is accepted; intermediate assistant turns must be `stop` or `toolUse`. Length/max-token, errors, aborted/content-filter and unexpected/incomplete states block proposal creation even after an earlier edit and regardless of independent check results.

Root-level `node_modules`, `dist`, `build`, `coverage`, `.cache` are ignored **only when absent from the tracked baseline**. Untracked generated directories absent from the baseline never enter a candidate. Tracked unchanged contents are retained, including in fresh verification. Otherwise fresh verification starts without them, so hidden agent-only dependencies cannot satisfy checks. Other generated files are subject to ordinary bounds and allowlist rules. `.git`, `.github`, global agent/credential configuration paths, and sensitive files cannot be changed even through a broad allowlist.

## Ownership, failure and limits

One deterministic issue/route marker and base-specific branch; any matching target-repository-identity open PR or existing branch blocks rather than adopting it. Fork PRs copying a marker/branch name are ignored; target-repository human/foreign branches remain blockers. This conservative MVP does not update existing PRs or recover orphans. Human/foreign branches, closed-PR reopening, ambiguous write results, and expected-head races never trigger retries. After reviewed merge/reopened issue, a new base permits a new cycle. A failed/uncertain publisher may leave a branch or commit; a human must inspect it. This is not global atomic uniqueness across external writers.

GitHub cannot atomically transact issue/config/target-base reads with PR creation. Revalidation occurs immediately before writes and again after commit, before PR creation; an independent post-create PR readback checks draft/open state, head/base repository IDs/refs/SHAs, App author, exact controlled body/marker and expected candidate commit, followed by another head read. External head changes block verified success without overwrite/close/retry. A concurrent edit after the last read remains possible. **Strict zero-race stale-PR prevention is not provided.** Passing tests do not establish issue completeness or semantic test quality. Human review remains mandatory. The controlled `Fixes example/issue-hub#N` line leaves an issue open until reviewed PR merge under GitHub's cross-repository closing rules.

No local Docker evidence is claimed. Run the new CI job with `REQUIRE_DOCKER=1`: it must actually run Docker, a fake OpenAI-compatible streaming provider, the real SDK tool loop, a synthetic code fix, fresh checks, host file/env canaries, and container timeout cleanup. Local tests also exercise both real SDK OpenAI-compatible and GitHub Copilot provider paths (including dynamic headers/auth, redirects, streaming bounds and post-edit truncation) with dummy keys and loopback servers. These tests are not live GitHub App/publication or real-model verification.
