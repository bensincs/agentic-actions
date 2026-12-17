# agentic-actions

A collection of reusable agent-powered GitHub Actions and workflows using [Pi](https://pi.dev) **1.10.0**. The first implemented action is a report-only PR reviewer.

```text
actions/
  pr-review/
    action.yml
    scripts/review.py
.github/workflows/
  review.yml       # Reusable PR-review workflow
  self-review.yml  # This repository calls the reusable workflow
  ci.yml           # Tests and workflow lint
```

Each action lives in its own directory under `actions/`. Reusable workflows stay in `.github/workflows/` as GitHub requires. No other agent tasks are implemented yet.

- Fetches PR metadata, file inventory, and the complete raw diff through GitHub REST.
- Reviews **same-repository, open PRs only**. Fork PRs skip without invoking a provider, including manual requests.
- No target checkout, target code execution, tools, PR comments, review submission, or repository writes.
- Produces a sanitized job summary and a `review.md` artifact (7-day retention).
- A successful job means a review was generated, **not** that the PR is safe or has no findings. Do not use this as a required approval/security gate.

## Reusable workflow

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

Releases use two commits: commit the core composite/script source, then commit the wrapper that pins that core SHA. Both commits must be published in this repository. For updates, first commit the source, then update the wrapper's action SHA in a second commit. Pin callers to the **wrapper commit**, not necessarily its older core SHA. Never substitute a caller-controlled checkout or dynamic workflow ref. The original `v1` tag remains unchanged; `v1.1.0` introduces the `actions/` collection layout.

## Tests

```sh
python3 -m unittest discover -s tests -v
PI_TEST_EXECUTABLE="$(command -v pi)" python3 -m unittest discover -s tests -v
actionlint
```

Tests use standard-library unittest, mock GitHub/CLI fixtures, and (when `PI_TEST_EXECUTABLE` is set) the real Pi CLI against a local fake streaming Chat Completions server with a dummy key. No external model requests. Copilot authentication/model access and Responses interoperability are configuration/mocked coverage, **not live-provider verified**. CI installs pinned Pi and enables the loopback integration test. Workflow lint uses actionlint 1.7.7. CI checks source resolution uses a fixed action commit, not the caller's checkout/ref.
