# agentic-actions

A collection of reusable agent-powered GitHub Actions and workflows using [Pi](https://pi.dev) **1.10.0**. Three actions are available: a labelled-issue implementer, a report-only PR reviewer, and a daily PR-only README maintainer.

```text
actions/
  issue-implementer/
    action.yml
    README.md
  pr-review/
    action.yml
    scripts/review.py
  readme-maintainer/
    action.yml
    scripts/maintain.py
.github/workflows/
  implement-issue.yml       # Reusable cross-repository issue workflow
  issue-sandbox-smoke.yml  # Manual public-fixture coding-stage test
  maintain-readme.yml       # Reusable README workflow
  maintain-this-readme.yml  # Daily caller for this repository
  review.yml       # Reusable PR-review workflow
  self-review.yml  # This repository calls the reusable workflow
  ci.yml           # Tests and workflow lint
```

Each action lives in its own directory under `actions/`. Reusable workflows stay in `.github/workflows/` as GitHub requires. The reviewer and maintainer have separate prompts and permissions.

## Labelled-issue implementer

A maintainer adds an approved target label, such as `target:service`, and then `pi:implement` to an issue. A reviewed routing file on the source repository's default branch selects the target repository, branch, sandbox image, allowed paths and checks. Issue text cannot grant access or choose an arbitrary target.

The reusable `.github/workflows/implement-issue.yml` checks the human's write access in both repositories, prepares an immutable snapshot, lets Pi edit inside a credential-free Docker container, and checks the exact candidate again in a fresh container. A separate publisher opens a draft PR using a single-target GitHub App token. It never writes the default branch, approves, merges, or closes an issue directly. GitHub may close the linked issue after a human merges its PR. Cross-user reruns are refused: another maintainer must apply the label as a new authorization.

**No real issue handler is enabled in this library.** To opt in:

1. Choose an issue-source repository and approved targets. A private planning repository can act as a hub for several targets. Issues shown in GitHub Projects work; Project-only draft items must first become issues.
2. Install a dedicated GitHub App on selected targets only, with Contents and Pull requests read/write. Put its private key **only in a protected source Environment**, restricted to the protected default branch. The caller and callee use the same physical secret name, `ISSUE_APP_PRIVATE_KEY`; the public client ID comes from `vars.ISSUE_APP_CLIENT_ID`. Do not keep repository/organization fallback copies of that private key.
3. Review `.github/issue-implementer.json`, including numeric repository IDs, image digest, path limits, verification commands and privacy settings. Add the small source caller from the [setup guide](actions/issue-implementer/README.md), pinned to an audited wrapper commit. Supply a separate OpenAI-compatible or Copilot model credential. The tested Core42 route uses `gpt-6-sol` at `https://api.core42.ai/v1`, with `provider.reasoningEffort: "none"` and `provider.maxTokens: 8192`.

Read the setup guide before activation. Source workflow artifacts contain target code, so a public source cannot process a private target. Other nonpublic cross-repository routes require explicit approval of the source artifact audience. App-created draft PRs can run the target's own CI before review: draft status is not a security gate. Review target workflow secret/deployment permissions first. Optional setup networking is unrestricted outbound traffic and can expose workspace data through candidate-controlled dependency metadata; use offline/prebuilt dependencies for confidential work unless that risk is explicitly accepted.

This is a bounded MVP, not unrestricted access to every repository or runtime. Existing matching PRs and branches block rather than being overwritten or updated. Owner App/Environment/route setup and a real installation test are still required; local API mocks are not live cross-repository publication evidence.

The manual **Test issue coding sandbox** workflow uses Core42 on a tiny public synthetic fixture. It tests only code editing and fresh checks, with no App credentials, real issue or PR publication. It is not a substitute for testing an approved route.

## PR reviewer

- Fetches PR metadata, file inventory, and the complete raw diff through GitHub REST.
- Reviews **same-repository, open PRs only**. Fork PRs skip without invoking a provider, including manual requests.
- No target checkout, target code execution, tools, PR comments, review submission, or repository writes.
- Produces a sanitized job summary and a `review.md` artifact (7-day retention).
- A successful job means a review was generated, **not** that the PR is safe or has no findings. Do not use this as a required approval/security gate.

## README maintainer

The second action reads the current default branch and proposes changes to **root `README.md` only**. It uses simple, factual language. It creates or updates at most one open maintainer PR. New maintenance cycles use `agentic-actions/readme-maintainer-<default-commit-SHA>`; an existing open proposal keeps its branch. It never writes the default branch, approves, or merges. No change means no branch or PR updates. Review every proposal; model output can be wrong.

Create this caller on your trusted default branch. The schedule belongs in the caller, not the reusable workflow. Use README maintainer release `v1.2.1` or an audited wrapper commit SHA. Prefer an audited 40-character **wrapper commit SHA**.

```yaml
name: Maintain README
on:
  schedule:
    - cron: '0 5 * * *'
  workflow_dispatch:
permissions:
  contents: write
  pull-requests: write
concurrency:
  group: readme-maintainer
  cancel-in-progress: false
jobs:
  maintain:
    if: github.ref == format('refs/heads/{0}', github.event.repository.default_branch)
    uses: bensincs/agentic-actions/.github/workflows/maintain-readme.yml@v1.2.1
    with:
      provider: openai-compatible
      model: your-model-id
      base-url: https://models.example.com/v1
      api: openai-completions
    secrets:
      provider-api-key: ${{ secrets.README_API_KEY }}
```

For Copilot, set `provider: github-copilot`, choose an exact available model, omit `base-url`, and map only `copilot-github-token: ${{ secrets.COPILOT_GITHUB_TOKEN }}`. Both providers use the same isolation as the reviewer. Inputs are `provider`, `model`, `base-url`, and `api`; scoped provider secrets have the same names as the reviewer. The composite `actions/readme-maintainer` additionally requires `github-token`. Prefer the wrapper: it supplies a dedicated trusted job, default-branch/event guard, 15-minute timeout, and publication concurrency. Direct callers must supply the same safeguards and use a clean trusted Linux runner. Use each action once per job.

This repository's `.github/workflows/maintain-this-readme.yml` runs daily at **05:00 UTC (09:00 UAE)** and supports manual dispatch on the default branch. It uses **`gpt-6-sol`**, Core42 `https://api.core42.ai/v1`, Chat Completions, and only the repository provider secret **`CORE42_API_KEY`**. The caller pins the wrapper; the wrapper pins its own source action. Provider calls consume quota. Scheduled runs can be delayed by GitHub.

### README safety and limits

- No target checkout, commands, tests, plugins, or project configuration discovery. The GitHub client fetches one immutable default-branch snapshot. Pi has no tools and receives only the selected provider credential, never the GitHub REST token. The reviewer helper supplies process isolation; its PR-review prompt is explicitly replaced.
- Evidence includes the complete existing README, root manifests, actual action/workflow text, and selected source/test files. Selection is deterministic: manifests first, YAML interfaces next, then source paths in lexical order. Filenames alone are not facts. Coverage omissions are supplied to the model. Unsupported files are not guessed from their names.
- Bounds: 5,000 tree entries, 32 evidence files plus README, 48,000 UTF-8 bytes per file/README, 240,000 combined evidence bytes, 2 MB per GitHub API response, 2 MB combined process output, 64 KB model JSON response, 240-second Pi timeout. Files are never truncated. Oversize essential manifests/action/workflow text fails; other oversize files are counted as omitted. Unsupported selected binary text fails. Hidden paths except workflow files, secret-like paths, dependency/build directories, symlinks/submodules, and non-allowlisted files are excluded. This is not general secret detection: unknown secrets accidentally committed in allowed public source can reach the provider.
- Model output must be a complete validated JSON document containing README text, not commands or paths. Empty, truncated, oversized, known-credential-bearing, heavily shortened, placeholder, or malformed output fails. Existing fenced examples and HTTP links must remain intact; changes needing those edits require manual maintenance. Warnings are preserved by instruction, not a proof of semantic equivalence. Prompt injection and documentation errors remain possible.
- A branch name is not ownership proof. Every ahead commit must be verified by GitHub as signed, authored by `github-actions[bot]`, committed by that bot or GitHub's `web-flow` signing identity, carry the fixed action marker, have one parent, and change only regular `README.md`. Existing PRs must also have the bot creator, fixed marker, same-repository head and expected base. Human/foreign/unsigned commits, edited ownership markers, extra files, or a changed default README under an open proposal fail for manual reconciliation. Do not edit maintainer branches by hand. Normal merge and squash merge need no branch cleanup: a new cycle starts from the latest default snapshot and leaves retained branches untouched. Closed PR head identities in the candidate's ahead chain block reopening, including intentional unmerged closure. Historical closed PRs with different heads do not block recovery of a fresh signed branch. A deleted branch with closed PR history for that same cycle is not recreated. A later default commit permits a new cycle, not reopening the closed PR.
- Before model generation, known-blocked Actions PR policy fails with an owner-decision message. Missing policy-read permission may prevent detecting this early; actual publication failures still fail. Contents-write and PR-write permissions and repository permission to let Actions create PRs are required. This action never changes repository policy. This repository's owner must decide whether to enable that permission; local tests do not establish it is enabled.
- Before publication, the script rechecks default and maintainer state. Open PR inventory and each selected branch's PR history must contain fewer than 100 entries; the signed ahead chain is bounded at 100 commits. It fails closed on multiple open maintainer PRs. New refs require absence. GitHub GraphQL `createCommitOnBranch` documents automatic signing when supported and atomically checks `expectedHeadOid` while appending the README-only commit; no author/committer override is supplied. Signature and ownership checks still apply after creation. If initial ref creation succeeds but the signed commit fails, a base-only ref has no ownership proof and requires manual reconciliation; it is never adopted by name alone. An uncertain request is never retried in that run. A subsequent run can recover a verified signed README-only branch and create its missing PR, including after historical closed PRs. No API transaction covers the default ref, maintainer ref, and PR creation: movement after final reads, PR edits/closure, and concurrent writers can still race. Use the wrapper's shared concurrency group; it cannot serialize external writers. No forced updates, resets, deletes, automatic approvals, or merges.
- The automatic `GITHUB_TOKEN` is used only for GitHub API access. Its PR events generally **do not trigger other workflows**. Do not work around this with a personal token. Run required checks through your normal approved process. Summaries contain only sanitized status, never raw model output, diagnostics, evidence bundles, or credentials. No maintainer artifacts are uploaded.

## Reusable PR-review workflow

Create `.github/workflows/pi-review.yml` in the caller repository. The examples use the `v1.1.0` release tag. For production, replace `v1.1.0` with an audited **40-character commit SHA** from this repository; update that pin deliberately when upgrading.

### GitHub Copilot

```yaml
name: Pi PR review
on:
  pull_request:
    types: [opened, synchronize, reopened]
permissions:
  contents: read
  pull-requests: read
jobs:
  review:
    if: github.event.pull_request.head.repo.full_name == github.repository
    uses: bensincs/agentic-actions/.github/workflows/review.yml@v1.1.0
    with:
      provider: github-copilot
      model: gpt-4.1
    secrets:
      copilot-github-token: ${{ secrets.COPILOT_GITHUB_TOKEN }}
```

`COPILOT_GITHUB_TOKEN` must be a dedicated credential accepted by Pi's Copilot provider with an eligible Copilot subscription/model. It is **not** the automatic `GITHUB_TOKEN`. Access and organization policy vary; this project does not provision tokens or entitlements. Provider requests can consume paid quotas. No provider credential is supplied by this repository.

### OpenAI-compatible endpoint (Chat Completions)

```yaml
name: Pi PR review
on:
  pull_request:
    types: [opened, synchronize, reopened]
permissions:
  contents: read
  pull-requests: read
jobs:
  review:
    if: github.event.pull_request.head.repo.full_name == github.repository
    uses: bensincs/agentic-actions/.github/workflows/review.yml@v1.1.0
    with:
      provider: openai-compatible
      model: your-model-id
      base-url: https://models.example.com/v1
      api: openai-completions
    secrets:
      provider-api-key: ${{ secrets.REVIEW_API_KEY }}
```

The endpoint must support streaming Chat Completions. `api: openai-responses` optionally selects streaming Responses; endpoint compatibility must be verified by the caller. Base URL is **trusted workflow configuration**, never PR data. Only HTTPS URLs without embedded credentials, query strings, or fragments are accepted. Use no secret-bearing URL paths. The endpoint and its redirects are trusted with the provider credential and PR diff; configure a trustworthy server. GitHub API requests independently refuse all redirects and use only `https://api.github.com` (GHES is not supported).

### Manual review

Use `workflow_dispatch` on the caller's trusted default branch:

```yaml
name: Manual Pi review
on:
  workflow_dispatch:
    inputs:
      pr-number:
        description: Open same-repository PR number
        required: true
        type: string
permissions:
  contents: read
  pull-requests: read
jobs:
  review:
    uses: bensincs/agentic-actions/.github/workflows/review.yml@v1.1.0
    with:
      pr-number: ${{ inputs.pr-number }}
      provider: openai-compatible
      model: your-model-id
      base-url: https://models.example.com/v1
    secrets:
      provider-api-key: ${{ secrets.REVIEW_API_KEY }}
```

Do not use `pull_request_target`, `secrets: inherit`, privileged caller tokens, or untrusted provider/model/URL inputs. Same-repository contributors who can modify caller workflows must already be trusted with the selected secrets. The wrapper skips fork events before installing Pi. The script rechecks the API's actual head repository for manual calls and defense in depth. Do not pass secrets to fork workflows.

## This repository's self-review

`.github/workflows/self-review.yml` calls the same published, SHA-pinned reusable workflow on same-repository PRs. It uses Core42 Compass at `https://api.core42.ai/v1`, model `gpt-6-sol`, and the repository Actions secret `CORE42_API_KEY`, mapped only to `provider-api-key`. It can also be dispatched manually with an open PR number. Fork PRs skip; concurrent runs for the same PR are cancelled. Provider calls consume the configured Compass quota. The key stays in GitHub Actions, never source or local configuration. Other repositories supply their own credentials.

## Interface

`.github/workflows/review.yml` accepts:

| Input | Required/default | Meaning |
| --- | --- | --- |
| `provider` | required | `github-copilot` or `openai-compatible` |
| `model` | required | Exact model ID; letters/digits, `_`, `.`, `/`, `-`; starts alphanumeric; max 200 characters |
| `base-url` | empty | Required HTTPS API root for compatible endpoints; forbidden for Copilot |
| `api` | `openai-completions` | Or `openai-responses` |
| `pr-number` | empty | Required for manual dispatch; PR events use event number |

Scoped secrets: `copilot-github-token` or `provider-api-key`, depending on provider. GitHub's automatic token is used **only** by the Python REST client, with `contents: read` and `pull-requests: read`. Pi receives only the selected provider credential. No workflow outputs; read the job summary/artifact. Findings do not change the job exit status. Missing credentials, API/provider errors, empty/truncated model output, oversize/incomplete diff, and PR movement fail the job clearly. Fork skips are not reviews.

The composite `actions/pr-review/action.yml` provides the same inputs plus required `github-token`. Direct callers use `bensincs/agentic-actions/actions/pr-review@v1.1.0` (prefer an audited full commit SHA). Prefer the reusable workflow, which supplies the permissions, event guard, timeout, and dedicated hosted job. Direct composite use requires a trusted clean Linux runner, Python 3, identical permissions/event policy, and a job timeout. Use the action once per job (fixed temporary install/report directories).

## Boundaries and limitations

- **Diff-only**: no checkout, surrounding files, tests, build, or static analysis. Model output is untrusted advice and may miss issues or invent findings. Prompt injection cannot be eliminated by instructions; isolation removes tools and unrelated credentials, not model influence.
- Hard bounds: 100 changed files, 200,000 UTF-8 diff bytes, 2 MB per metadata/file-list response, 2 MB combined Pi stdout/stderr, 64 KB final review, 30-second REST request timeout, 240-second Pi timeout, 10-minute workflow timeout. No partial diff is deliberately sent. Provider context errors fail rather than retry with omitted data.
- File count, diff-section count, hunk lengths, and text additions/deletions are checked. Missing API patches, binary changes, and rename-only changes receive coverage notices. GitHub can omit non-text content; no report is a clean bill for such content. Oversize/truncated text input fails instead of producing a partial approval.
- Head **and base** SHAs are checked before/after diff fetch and after generation. PR-event head must match its event SHA. Movement discards the generated review; rerun. Checks cannot prevent changes after the final API read.
- PR titles, bodies, and branch names are not needed or sent. Filenames/diff enter Pi as untrusted JSON **stdin**, not shell commands, CLI arguments, or `@file` references.
- Fresh temporary HOME/config/cwd; allowlisted environment; no inherited GitHub token, cloud credentials, proxy variables, `NODE_OPTIONS`, or ambient Pi settings. Discovery of extensions, MCP, skills, prompt templates, themes, context files, and project configuration is disabled; tools and persisted sessions are disabled. Automatic catalog refresh, retry, and compaction are disabled. This is not an OS/container sandbox: the trusted Pi/Node/dependency code itself has runner privileges.
- Reports escape model output as inert HTML text (including links/images). Raw provider diagnostics, JSON event streams, diffs, and config directories are not uploaded or logged. Known GitHub/provider credential strings and their URL/JSON-escaped forms are scrubbed defensively. This is not general secret detection; changed code can itself contain unknown secrets and is sent to the configured provider. Report access/retention follows caller repository policy.
- Node **22.19.0**, Pi **1.10.0**, upstream Actions pinned by full commit SHA. npm installation uses `--ignore-scripts`; Pi's transitive npm dependencies are **not lockfile-pinned**. Review dependency and provider trust before granting secrets. Hosted Ubuntu only in the wrapper.

## Source resolution and releases

Reusable workflow checkout defaults to the **caller**, and `github.workflow_ref` also identifies the caller. This project does neither. The wrapper uses `bensincs/agentic-actions/actions/pr-review@<fixed-source-commit>` as a composite action. GitHub downloads that action source; `github.action_path` resolves its bundled Python script. No target repository is checked out at runtime.

Releases use two commits: commit the core composite/script source, then commit the wrapper that pins that core SHA. Both commits must be published in this repository. For updates, first commit the source, then update the wrapper's action SHA in a second commit. Pin callers to the **wrapper commit**, not necessarily its older core SHA. Never substitute a caller-controlled checkout or dynamic workflow ref. The original `v1` tag remains unchanged; `v1.1.0` introduces the `actions/` collection layout. `v1.2.0` adds the README maintainer; historical release tags remain unchanged. For the maintainer, commit core source first, then its wrapper pin, then the own-repository caller pin to that wrapper commit. Publish those commits in order before enabling the caller. `github.action_path` also resolves the bundled sibling reviewer helper from the same pinned source repository, not from caller files.

## Tests

```sh
python3 -m unittest discover -s tests -v
PI_TEST_EXECUTABLE="$(command -v pi)" python3 -m unittest discover -s tests -v
actionlint
```

Tests cover both actions, including README evidence bounds, output checks, ownership, no-change behavior, PR creation/update, drift, signed-commit API contracts and head races, historical partial recovery, and repeated merge/squash-merge lifecycles with retained branches and human default edits. A fresh shallow-clone fixture reproduces missing pin objects before fetching full history as CI requires. They use standard-library unittest, mock GitHub/CLI fixtures, and (when `PI_TEST_EXECUTABLE` is set) the real Pi CLI against a local fake streaming Chat Completions server with a dummy key. No external model requests. Copilot authentication/model access and Responses interoperability are configuration/mocked coverage, **not live-provider verified**. CI installs pinned Pi and enables the loopback integration test. Workflow lint uses actionlint 1.7.7. CI checks source resolution uses a fixed action commit, not the caller's checkout/ref.
