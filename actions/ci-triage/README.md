# CI triage

Read-only investigation of one completed failed/timed-out GitHub Actions run. Produces a concise diagnosis, evidence, uncertainty and human next steps in a sanitized job summary and `triage.md` artifact (7-day retention). It never modifies code, retries deployments, creates issues or posts PR comments.

## Recommended usage

Call the reusable `.github/workflows/triage-ci.yml` workflow from trusted default-branch code. Pin it to a reviewed full commit SHA when published. Do not check out the failed run's code. Example caller:

```yaml
name: Investigate CI
on:
  workflow_run:
    workflows: [CI]
    types: [completed]
  workflow_dispatch:
    inputs:
      run-id:
        description: Completed failed CI run ID in this repository
        required: true
        type: string
permissions:
  actions: read
  contents: read
  pull-requests: read
jobs:
  triage:
    if: >-
      github.ref == format('refs/heads/{0}', github.event.repository.default_branch) &&
      (github.event_name == 'workflow_dispatch' ||
       (github.event.workflow_run.conclusion == 'failure' ||
        github.event.workflow_run.conclusion == 'timed_out'))
    uses: bensincs/agentic-actions/.github/workflows/triage-ci.yml@REVIEWED_FULL_COMMIT_SHA
    with:
      provider: openai-compatible
      model: gpt-6-sol
      base-url: https://api.core42.ai/v1
      run-id: ${{ inputs.run-id || '' }}
      trusted-workflow: CI
    secrets:
      provider-api-key: ${{ secrets.CORE42_API_KEY }}
```

For Copilot, set `provider: github-copilot`, an exact available model ID, omit `base-url`, and explicitly pass `copilot-github-token` instead. Use a dedicated Copilot credential, never the automatic GitHub token. OpenAI-compatible endpoints support `api: openai-completions` (default) or `openai-responses`. Only trusted HTTPS base URLs without embedded credentials, query or fragment are accepted. Model IDs must be exact, not fuzzy patterns or thinking suffixes. Endpoint/model availability is the operator's responsibility.

Direct composite action callers supply the same inputs plus `github-token: ${{ github.token }}`. The REST token requires exactly the read permissions `actions: read`, `contents: read`, and `pull-requests: read`: run/job/log evidence, Git source blobs, and commit-to-PR/PR-head association checks respectively. Both caller and reusable workflow must declare all three; unspecified permissions are `none`. Fork checks must not be bypassed to avoid the PR permission. `run-id` is required for manual dispatch and ignored for automatic events. `trusted-workflow` optionally restricts the target's exact workflow name (recommended for automatic events). Only `workflow_run` and default-branch `workflow_dispatch` are supported. Workflows cannot grant themselves more permissions than their caller. No write permission or `secrets: inherit` is needed.

## Trust and data handling

- Automatic events use the triggering run ID and verify its attempt/SHA/workflow identity through the fixed `api.github.com` API. Manual IDs must belong to the exact caller repository. Only completed `failure`/`timed_out` runs qualify; cancellation/action-required do not.
- Fork runs skip before the provider call. Both `head_repository` and actual associated PR head repositories are checked via the API, including commit-to-PR associations. Missing/unverifiable PR metadata fails closed. Historical PR metadata can change; deleted heads can cause safe skips.
- The action and sibling `pr-review` Pi helper resolve from the pinned action bundle, never a caller checkout. Selected source is read as regular UTF-8 Git blobs from the API-reported run `head_sha`, with original raw-byte blob hashes checked before any text normalization. Ordinary LF and CRLF text are supported. This identifies the fetched blobs, **not the tree actually checked out or executed by failed jobs**. PR merge/custom checkouts, external actions and generated code may differ. The model input and report explicitly carry this uncertainty; fetched source is not guaranteed tested source. Nothing from the target is executed. No checkout, archive extraction, target artifacts, cache restore or log shell interpolation occurs.
- The logs API's signed redirect is accepted only for HTTPS subdomains of `blob.core.windows.net` or `actions.githubusercontent.com`, port 443/default. Download requests contain no Authorization. Further redirects and all other API redirects are refused. Signed URLs are never printed or sent to the model.
- Failed job logs, names and selected source are untrusted data. Known action credentials and common credential patterns are redacted before provider submission and again before reporting. This is **best effort, not perfect secret detection**. Do not use this action where even redacted source/log excerpts cannot leave the repository for the chosen provider. No raw-log artifacts, provider diagnostics, environment dumps or session files are published.
- Model output is escaped inside an inert HTML `pre` block, not rendered as executable workflow commands, images, links or model-supplied HTML. Diagnosis can still be wrong or influenced by malicious evidence. Treat suggested steps as untrusted advice requiring human review.
- Pi 1.10.0 runs with Node 22.19.0, fresh temporary home/work/context, tools/discovery/MCP/extensions/skills disabled, no session and no automatic retries. Its environment excludes the GitHub REST token and unrelated runner credentials. The selected provider credential exists only in its environment, not argv or literal config.

## Bounds and honest failure

At most 80 GET requests, 2 MB per response and 20 MB aggregate downloaded evidence; 30-second request timeouts; wrapper timeout 10 minutes. At most 100 jobs and 12 failed/timed-out jobs, using the exact run attempt. Each failed log must be available and nonempty within 2 MB. Oversized, expired or missing logs fail investigation rather than imply success. Log excerpts prioritize the latest error context, then the last 60 lines (latest first), then earlier error contexts as budget permits. Selected lines are emitted in line-number order, capped at 10,000 characters per job including separators with 1,000-character line caps. Coverage states the selected/omitted line counts; gaps mean omitted evidence, not continuous context. Similar normalized error excerpts share a representative log within the run; distinct details may be omitted. This is not global deduplication. Repeated runs create separate reports, but no duplicate external posts.

Source selection is deterministic: the failed workflow, root build manifests, explicitly referenced safe source paths, and referenced local action code. Recursive Git tree must be complete and no more than 5,000 entries. Candidate scan reads at most 32 candidates, up to 16 files, 32 KB/file and 160 KB total. Dotfiles other than `.github` and credential-like filenames are excluded; symlinks/submodules/binary or oversized workflow source fail closed. Other unsupported files are omitted with notices. This is bounded context, not a complete repository audit. External action source is not fetched. Only safe recognized source/manifests are eligible, including explicitly referenced Go (`.go`) and Rust (`.rs`) source; a manifest can still contain an unrecognized secret.

Provider input is capped at 400 KB; helper output at 2 MB and final model text at 64 KB. Pi's request budget is 4,096 output tokens. Empty, malformed, truncated, tool-bearing or failed model responses fail honestly. No provider is called for fork skips; a skip is not a diagnosis. A changed run attempt invalidates the result. No claim is made that tests ran, a fix was verified, or the failure has only one cause.

The library caller targets its `CI` workflow and uses Core42 `https://api.core42.ai/v1`, exact model `gpt-6-sol`, secret `CORE42_API_KEY`. Manual dispatch can investigate an existing failed run; no intentionally failing workflow is required. Publication pins are maintained as core → wrapper → caller commits by the integrator; no release tag is created here.
