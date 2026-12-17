"""Public synthetic contracts for the opt-in cross-repository wrapper."""
import pathlib
import re
import subprocess
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]


class IssueWorkflowTests(unittest.TestCase):
    def test_reusable_only_and_immutable_core_objects(self):
        text = (ROOT / '.github/workflows/implement-issue.yml').read_text()
        self.assertIn('  workflow_call:', text)
        self.assertNotIn('\n  issues:', text.split('\npermissions:', 1)[0])
        self.assertNotIn('secrets: inherit', text)
        self.assertIn("github.event.label.name == 'pi:implement'", text)
        self.assertIn('github.event.repository.default_branch', text)
        pins = re.findall(r'uses: bensincs/agentic-actions/actions/issue-implementer@([0-9a-f]{40})', text)
        self.assertEqual(len(pins), 5)
        self.assertEqual(len(set(pins)), 1)
        subprocess.run(['git', 'merge-base', '--is-ancestor', pins[0], 'HEAD'], cwd=ROOT, check=True)
        subprocess.run(['git', 'diff', '--exit-code', pins[0], '--', 'actions/issue-implementer'], cwd=ROOT, check=True)
        for path in ['cli.mjs', 'model.mjs', 'package-lock.json', 'action.yml']:
            subprocess.run(['git', 'cat-file', '-e', f'{pins[0]}:actions/issue-implementer/{path}'], cwd=ROOT, check=True)
        for use in re.findall(r'uses: (\S+)', text):
            self.assertRegex(use, r'@[0-9a-f]{40}$')

    def test_rerunner_guard_uses_native_github_context_before_token_minting(self):
        text = (ROOT / '.github/workflows/implement-issue.yml').read_text()
        prepare_guard = text.split('  prepare:\n    if: >-\n', 1)[1].split('    runs-on:', 1)[0]
        self.assertIn('github.triggering_actor == github.actor', prepare_guard)
        self.assertNotIn('env.', prepare_guard)
        self.assertNotIn('github.event.issue.body', prepare_guard)

    def test_credentials_job_isolation_mint_scope_and_artifact_ids(self):
        text = (ROOT / '.github/workflows/implement-issue.yml').read_text()
        prepare, rest = text.split('\n  code:', 1)
        code, publisher = rest.split('\n  publish:', 1)
        self.assertLess(prepare.index('phase: select'), prepare.index('actions/create-github-app-token@'))
        self.assertIn('permission-contents: read', prepare)
        self.assertIn('permission-pull-requests: read', prepare)
        for job in [prepare, publisher]:
            self.assertIn('owner: ${{ steps.route.outputs.owner }}', job)
            self.assertIn('repositories: ${{ steps.route.outputs.repository }}', job)
        self.assertNotIn('ISSUE_APP_PRIVATE_KEY', code)
        self.assertNotIn('environment:', code)
        self.assertNotIn('target-token:', code)
        self.assertNotIn('create-github-app-token', code)
        self.assertIn('copilot-provider-key: ${{ secrets.copilot-provider-key }}', code)
        self.assertIn('openai-provider-key: ${{ secrets.openai-provider-key }}', code)
        self.assertNotIn('provider-key', publisher)
        self.assertIn('permission-contents: write', publisher)
        self.assertIn('permission-pull-requests: write', publisher)
        self.assertLess(publisher.index('phase: target'), publisher.index('actions/create-github-app-token@'))
        self.assertIn('artifact-ids: ${{ needs.prepare.outputs.snapshot-id }}', publisher)
        self.assertIn('artifact-ids: ${{ needs.code.outputs.proposal-id }}', publisher)
        self.assertNotIn('actions/checkout', text)
        self.assertNotIn('contents: write', text.split('jobs:', 1)[0])

    def test_environment_only_same_name_key_handoff_and_nonsecret_client_input(self):
        text = (ROOT / '.github/workflows/implement-issue.yml').read_text()
        header, jobs = text.split('\njobs:', 1)
        inputs, secrets = header.split('    secrets:', 1)
        self.assertRegex(inputs, r'app-client-id:\n        description: [^\n]+\n        type: string\n        required: true')
        self.assertIn('      ISSUE_APP_PRIVATE_KEY:\n        required: true', secrets)
        self.assertNotIn('app-client-id', secrets)
        self.assertNotIn('app-private-key', text)
        prepare, rest = jobs.split('\n  code:', 1)
        code, publisher = rest.split('\n  publish:', 1)
        for job in [prepare, publisher]:
            self.assertIn('environment: ${{ inputs.environment }}', job)
            self.assertIn('client-id: ${{ inputs.app-client-id }}', job)
            self.assertIn('private-key: ${{ secrets.ISSUE_APP_PRIVATE_KEY }}', job)
        self.assertNotIn('environment:', code)
        self.assertNotIn('ISSUE_APP_PRIVATE_KEY', code)
        self.assertNotIn('app-client-id', code)
        doc = (ROOT / 'actions/issue-implementer/README.md').read_text()
        self.assertIn('app-client-id: ${{ vars.ISSUE_APP_CLIENT_ID }}', doc)
        self.assertIn('ISSUE_APP_PRIVATE_KEY: ${{ secrets.ISSUE_APP_PRIVATE_KEY }}', doc)
        self.assertNotIn('secrets.ISSUE_APP_CLIENT_ID', doc)
        self.assertNotIn('app-private-key:', doc)
        self.assertIn('Never create a repository/organization secret fallback', doc)
        self.assertIn('protected default branch', doc)
        self.assertIn('not** that it is nonempty', doc)
        self.assertIn('exists only in the Environment', doc)

    def test_target_ci_is_an_explicit_activation_prerequisite(self):
        doc = (ROOT / 'actions/issue-implementer/README.md').read_text()
        for warning in ['draft PRs can trigger other target-repository workflows before human review',
                        'Draft status is not approval or a security barrier',
                        'workflow-recursion suppression', 'Before opting in',
                        'production secrets, writable credentials or deployment capabilities',
                        'pull_request_target', 'human approval boundary']:
            self.assertIn(warning, doc)

    def test_manual_live_smoke_is_synthetic_default_branch_only_and_not_publisher(self):
        workflow = (ROOT / '.github/workflows/issue-sandbox-smoke.yml').read_text()
        helper = (ROOT / 'examples/issue-implementer/live-sandbox-smoke.mjs').read_text()
        self.assertIn('  workflow_dispatch:', workflow)
        self.assertNotIn('\n  issues:', workflow)
        self.assertIn('github.event.repository.default_branch', workflow)
        self.assertIn('github.actor == github.triggering_actor', workflow)
        self.assertIn('persist-credentials: false', workflow)
        self.assertIn('ISSUE_SMOKE_API_KEY: ${{ secrets.CORE42_API_KEY }}', workflow)
        self.assertNotIn(': write', workflow)
        for forbidden in ('ISSUE_APP_PRIVATE_KEY', 'create-github-app-token', 'target-token'):
            self.assertNotIn(forbidden, workflow)
        for forbidden in ('publish.mjs', 'github.mjs', 'SOURCE_TOKEN', 'ISSUE_APP_PRIVATE_KEY'):
            self.assertNotIn(forbidden, helper)
        self.assertIn("allow: ['app.mjs']", helper)
        self.assertIn('await verify(root, baseline, candidate, route)', helper)
        self.assertIn('realGithubIssueOrAppOrPublicationUsed: false', helper)

    def test_required_docker_evidence_and_no_lifecycle_hooks(self):
        ci = (ROOT / '.github/workflows/ci.yml').read_text()
        self.assertIn("REQUIRE_DOCKER: '1'", ci)
        self.assertIn('npm test --prefix actions/issue-implementer', ci)
        core = (ROOT / 'actions/issue-implementer/action.yml').read_text()
        self.assertIn('npm ci --ignore-scripts', core)
        model = (ROOT / 'actions/issue-implementer/model.mjs').read_text()
        self.assertIn("SAFE_TOOLS = ['docker_bash']", model)
        self.assertIn('session.getActiveToolNames()', model)
        self.assertIn('modelsPath: null', model)
        self.assertIn('SessionManager.inMemory', model)
        self.assertIn('retry: { enabled: false }', model)


if __name__ == '__main__':
    unittest.main()
