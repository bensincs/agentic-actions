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
        self.assertNotIn('app-private-key', code)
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
