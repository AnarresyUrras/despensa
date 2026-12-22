import unittest
from unittest.mock import patch

import pr_description as prd


PR = {
    'number': 26, 'state': 'open', 'created_at': '2026-12-06T12:00:00Z',
    'title': 'ci(dependabot): group related dependencies (#26)',
    'body': '', 'user': {'login': 'developer', 'type': 'User'},
    'head': {'sha': 'abcdef1234567890', 'ref': 'ci/DEV-05-grouping', 'repo': {'full_name': 'owner/repo'}},
    'base': {'sha': '0123456789abcdef'},
}
TEMPLATE = '## Changelog\n\n- **Date:** YYYY-MM-DD\n\nCloses #'
CI = {'status': 'success — [CI #123](https://github.com/owner/repo/actions/runs/123)',
      'tests': 'Passed — 151 passed | 2 expected fail (153)',
      'lint': '11 problems (0 errors, 11 warnings)', 'build': 'Passed', 'install': 'Passed'}
ISSUE = {'number': 26, 'title': '[DEV-05] Group updates',
         'body': '## Background\nDependency conflicts.\n\n## Out of scope\n- ESLint 10 migration.',
         'labels': [{'name': 'type: technical debt'}]}


class DescriptionTests(unittest.TestCase):
    def test_explicit_issue_and_conventional_commit_suffix(self):
        self.assertEqual(prd.issue_reference(PR, []), (26, 'Refs'))
        self.assertEqual(prd.issue_reference(dict(PR, body='Closes #26'), []), (26, 'Closes'))
        self.assertEqual(prd.issue_reference(dict(PR, body='Closes #26\nCloses #27'), []), (None, None))
        self.assertEqual(prd.issue_reference(dict(PR, title='No reference'), [{'commit': {'message': 'fix: change (#26)'}}]), (26, 'Refs'))

    def test_pristine_template_recognized_but_manual_body_preserved(self):
        self.assertTrue(prd.is_template(TEMPLATE, TEMPLATE))
        self.assertTrue(prd.is_template('Commit subject\n\n' + TEMPLATE, TEMPLATE))
        self.assertTrue(prd.is_template('', TEMPLATE))
        self.assertFalse(prd.is_template(TEMPLATE.replace('YYYY-MM-DD', '2026-12-06'), TEMPLATE))

    def test_managed_section_is_idempotent_and_preserves_notes(self):
        body = 'Manual notes\n\n' + prd.managed(prd.CI_START, prd.CI_END, 'Pending') + '\n\nKeep this'
        updated = prd.replace_or_append(body, prd.CI_START, prd.CI_END, 'Passed')
        self.assertIn('Manual notes', updated)
        self.assertTrue(updated.endswith('Keep this'))
        self.assertEqual(updated.count(prd.CI_START), 1)
        self.assertEqual(prd.replace_or_append(updated, prd.CI_START, prd.CI_END, 'Passed'), updated)

    def test_parse_ci_counts_preserves_expected_failures(self):
        log = ('2026-12-06T11:00:00Z \x1b[32m Test Files 13 passed (13)\x1b[0m\n'
               '2026-12-06T11:00:00Z \x1b[32m Tests 151 passed | 2 expected fail (153)\x1b[0m\n'
               '2026-12-06T11:00:00Z ✖ 11 problems (0 errors, 11 warnings)\n')
        self.assertEqual(prd.parse_logs(log), {'tests': '151 passed | 2 expected fail (153)', 'files': '13 passed (13)', 'lint': '11 problems (0 errors, 11 warnings)', 'python': None})
        self.assertIsNone(prd.parse_logs('npm error ERESOLVE')['tests'])

    def test_generated_fields_use_evidence_not_guesses(self):
        content = prd.description(PR, ISSUE, 'Refs', [{'commit': {'message': 'ci: group updates (#26)'}}],
                                  [{'filename': '.github/dependabot.yml', 'status': 'modified', 'additions': 40, 'deletions': 1}], CI, 'Not recorded')
        for expected in ('Dependency conflicts.', 'technical debt', '151 passed | 2 expected fail',
                         '0 errors, 11 warnings', 'Refs #26', '0 test file(s) changed',
                         'Regression tests before fix (RED):** Not recorded', 'ESLint 10 migration'):
            self.assertIn(expected, content)
        self.assertNotIn('Closes #26', content)
        self.assertNotIn('YYYY-MM-DD', content)

    def test_copied_text_does_not_close_unrelated_issues(self):
        self.assertEqual(prd.one_line('fix: Closes #99'), 'fix: Closes issue 99')
        self.assertEqual(prd.section('## Background\nResolves #99', ['Background']), 'Resolves issue 99')

    @patch.object(prd, 'job_logs')
    @patch.object(prd, 'api')
    def test_ci_success_reads_actual_counts(self, api, job_logs):
        run = {'id': 123, 'head_sha': PR['head']['sha'], 'event': 'pull_request', 'status': 'completed',
               'conclusion': 'success', 'created_at': '2026-12-06', 'run_number': 1, 'html_url': 'https://github.com/owner/repo/actions/runs/123'}
        job = {'id': 456, 'name': 'test', 'steps': [{'name': n, 'conclusion': 'success'} for n in ('PR automation tests', 'Run npm ci', 'Lint', 'Tests', 'Build')]}
        api.side_effect = [{'workflow_runs': [run]}, {'jobs': [job]}]
        job_logs.return_value = 'Ran 14 tests in 0.005s\nOK\nTests 151 passed | 2 expected fail (153)\nTest Files 13 passed (13)\n11 problems (0 errors, 11 warnings)'
        evidence = prd.ci_evidence('owner/repo', PR['head']['sha'], 'pull_request')
        self.assertEqual(evidence['tests'], 'Passed — 151 passed | 2 expected fail (153); files: 13 passed (13)')
        self.assertEqual(evidence['lint'], '11 problems (0 errors, 11 warnings)')
        self.assertEqual(evidence['build'], 'Passed')
        self.assertEqual(evidence['python'], '14 tests run — OK')
        job_logs.assert_called_once_with('owner/repo', 456)

    @patch.object(prd, 'ci_evidence', return_value=CI)
    @patch.object(prd, 'api')
    def test_fresh_template_is_completed_and_refreshed(self, api, ci):
        p = dict(PR, body=TEMPLATE)
        commits = [{'commit': {'message': 'ci: group updates (#26)'}}]
        files = [{'filename': '.github/dependabot.yml', 'status': 'modified', 'additions': 40, 'deletions': 1}]
        api.side_effect = [p, commits, files, ISSUE, p, {}]
        prd.update_pr('owner/repo', 26, 'workflow_dispatch', {}, TEMPLATE)
        first = api.call_args.kwargs['body']['body']
        self.assertNotIn('YYYY-MM-DD', first)
        self.assertIn('Refs #26', first)
        self.assertIn('151 passed | 2 expected fail', first)
        self.assertEqual(first.count(prd.START), 1)
        p = dict(p, body=first + '\n\nKeep my notes')
        ci.return_value = dict(CI, tests='Failed — 1 failed (1)')
        api.side_effect = [p, commits, files, ISSUE, p, {}]
        prd.update_pr('owner/repo', 26, 'workflow_run', {'workflow_run': {'head_sha': p['head']['sha']}}, TEMPLATE)
        updated = api.call_args.kwargs['body']['body']
        self.assertIn('Failed — 1 failed (1)', updated)
        self.assertTrue(updated.endswith('Keep my notes'))
        self.assertEqual(updated.count(prd.START), 1)

    @patch.object(prd, 'api')
    def test_ci_no_matching_run_is_pending(self, api):
        api.return_value = {'workflow_runs': []}
        evidence = prd.ci_evidence('owner/repo', PR['head']['sha'], 'pull_request')
        self.assertEqual(evidence['tests'], 'Pending')
        self.assertEqual(evidence['build'], 'Pending')

    @patch.object(prd, 'job_logs', return_value='npm error ERESOLVE')
    @patch.object(prd, 'api')
    def test_ci_failure_does_not_invent_test_results(self, api, job_logs):
        run = {'id': 123, 'head_sha': PR['head']['sha'], 'event': 'pull_request', 'status': 'completed',
               'conclusion': 'failure', 'created_at': '2026-12-06', 'run_number': 1, 'html_url': 'https://github.com/owner/repo/actions/runs/123'}
        job = {'id': 456, 'name': 'test', 'steps': [{'name': 'Run npm ci', 'conclusion': 'failure'},
               *[{'name': n, 'conclusion': 'skipped'} for n in ('Lint', 'Tests', 'Build')]]}
        api.side_effect = [{'workflow_runs': [run]}, {'jobs': [job]}]
        evidence = prd.ci_evidence('owner/repo', PR['head']['sha'], 'pull_request')
        self.assertEqual(evidence['install'], 'Failed')
        for key in ('tests', 'lint', 'build'):
            self.assertEqual(evidence[key], 'Skipped')

    @patch.object(prd, 'api')
    def test_stale_ci_and_fork_are_not_allowed_to_update(self, api):
        api.return_value = PR
        prd.update_pr('owner/repo', 26, 'workflow_run', {'workflow_run': {'head_sha': 'old'}}, TEMPLATE)
        self.assertEqual(api.call_count, 1)
        api.reset_mock()
        api.return_value = dict(PR, head=dict(PR['head'], repo={'full_name': 'other/fork'}))
        prd.update_pr('owner/repo', 26, 'workflow_dispatch', {}, TEMPLATE)
        self.assertEqual(api.call_count, 1)

    @patch.object(prd, 'api')
    def test_target_numbers_rejects_push_and_fork(self, api):
        for run in [{'event': 'push', 'head_repository': {'full_name': 'owner/repo'}},
                    {'event': 'pull_request', 'head_repository': {'full_name': 'other/fork'}}]:
            self.assertEqual(prd.target_numbers('owner/repo', 'workflow_run', {'workflow_run': run}), [])
        api.assert_not_called()

    @patch.object(prd, 'ci_evidence', return_value=CI)
    @patch.object(prd, 'api')
    def test_existing_dependabot_notes_preserved_and_ci_prepended(self, api, ci):
        p = dict(PR, body='Dependabot release notes', user={'type': 'Bot', 'login': 'dependabot[bot]'})
        api.side_effect = [p, p, {}]
        prd.update_pr('owner/repo', 26, 'workflow_dispatch', {}, TEMPLATE)
        body = api.call_args.kwargs['body']['body']
        self.assertTrue(body.startswith(prd.CI_START))
        self.assertTrue(body.endswith('Dependabot release notes'))
        self.assertIn('151 passed | 2 expected fail', body)
        self.assertEqual(body.count(prd.CI_START), 1)

    @patch.object(prd, 'ci_evidence', return_value=CI)
    @patch.object(prd, 'api')
    def test_concurrent_manual_edit_not_overwritten(self, api, ci):
        p = dict(PR, body='Manual text')
        api.side_effect = [p, dict(p, body='Updated by developer')]
        prd.update_pr('owner/repo', 26, 'workflow_dispatch', {}, TEMPLATE)
        self.assertEqual(api.call_count, 2)
        self.assertTrue(all('body' not in call.kwargs for call in api.call_args_list))

class AutomationRegressionTests(unittest.TestCase):

    @patch.object(prd, 'ci_evidence', return_value=CI)
    @patch.object(prd, 'api')
    def test_ci_results_visible_before_dependabot_notes(self, api, ci):
        notes = 'Release notes\n<details>\nTruncated content'

        p = dict(
            PR,
            body=notes,
            user={'type': 'Bot', 'login': 'dependabot[bot]'}
        )

        api.side_effect = [p, p, {}]

        prd.update_pr(
            'owner/repo', 26, 'workflow_dispatch', {}, TEMPLATE
        )

        body = api.call_args.kwargs['body']['body']

        self.assertTrue(body.startswith(prd.CI_START))
        self.assertIn(notes, body)
        self.assertEqual(body.count(prd.CI_START), 1)

    def test_parse_python_test_results(self):
        log = (
            '2026-12-06T14:08:10Z Ran 14 tests in 0.005s\n'
            '2026-12-06T14:08:10Z OK\n'
        )

        result = prd.parse_logs(log)

        self.assertEqual(result.get('python'), '14 tests run — OK')

    def test_ci_section_includes_python_results(self):
        evidence = dict(CI, python='14 tests run — OK')

        content = prd.ci_section(evidence, PR['head']['sha'])

        self.assertIn('14 tests run — OK', content)


class LogAndTriggerRegressionTests(unittest.TestCase):
    def test_realistic_cli_prefixed_colored_log(self):
        log = (
            'test\tPR automation tests\t2026-12-06T14:08:10.357Z Ran 17 tests in 0.005s\n'
            'test\tPR automation tests\t2026-12-06T14:08:10.358Z OK\n'
            'test\tLint\t2026-12-06T14:08:22Z ✖ 11 problems (0 errors, 11 warnings)\n'
            'test\tTests\t2026-12-06T14:08:31Z \x1b[2m Test Files \x1b[32m13 passed\x1b[0m (13)\n'
            'test\tTests\t2026-12-06T14:08:31Z \x1b[2m Tests \x1b[32m151 passed\x1b[0m | 2 expected fail (153)\n'
        )
        self.assertEqual(prd.parse_logs(log), {
            'tests': '151 passed | 2 expected fail (153)',
            'files': '13 passed (13)',
            'lint': '11 problems (0 errors, 11 warnings)',
            'python': '17 tests run — OK',
        })

    def test_full_v2_summary_excludes_focused_runs(self):
        log = 'test\tReal isolated Supabase\t2026-12-06T14:08:31Z V2 browser result: 74/74 passed (full)\n'
        self.assertEqual(prd.parse_logs(log)['v2'], '74/74 passed (full)')
        self.assertNotIn('v2', prd.parse_logs('V2 browser result: 4/4 passed (focused)\n'))

    def test_python_failures_and_missing_summary(self):
        self.assertEqual(prd.parse_logs('Ran 2 tests in 0.01s\n\nFAILED (failures=1)\n')['python'],
                         '2 tests run — FAILED (failures=1)')
        self.assertIsNone(prd.parse_logs('Ran 2 tests in 0.01s\n')['python'])

    @patch.object(prd.subprocess, 'run')
    def test_job_logs_uses_cli_download(self, run):
        run.return_value.returncode = 0
        run.return_value.stdout = 'CI log'
        self.assertEqual(prd.job_logs('owner/repo', 456), 'CI log')
        self.assertEqual(run.call_args.args[0],
                         ['gh', 'run', 'view', '--repo', 'owner/repo', '--job', '456', '--log'])
        run.return_value.returncode = 1
        with self.assertRaises(RuntimeError):
            prd.job_logs('owner/repo', 456)

    def test_existing_ci_block_moves_before_notes_without_duplicates(self):
        notes = 'Release notes\n<details>\nTruncated content'
        old = notes + '\n\n' + prd.managed(prd.CI_START, prd.CI_END, 'Pending')
        updated = prd.prepend_ci(old, 'Passed')
        self.assertTrue(updated.startswith(prd.CI_START))
        self.assertTrue(updated.endswith(notes))
        self.assertEqual(updated.count(prd.CI_START), 1)
        self.assertEqual(prd.prepend_ci(updated, 'Passed'), updated)

    @patch.object(prd, 'api')
    def test_workflow_run_requested_and_completed_select_current_pr(self, api):
        run = {'event': 'pull_request', 'head_repository': {'full_name': 'owner/repo'},
               'head_branch': PR['head']['ref'], 'head_sha': PR['head']['sha']}
        api.return_value = [PR, dict(PR, number=27, head=dict(PR['head'], sha='old'))]
        for action in ('requested', 'completed'):
            self.assertEqual(prd.target_numbers('owner/repo', 'workflow_run',
                                               {'action': action, 'workflow_run': run}), [26])
        self.assertEqual(prd.target_numbers('owner/repo', 'pull_request_target', {}), [])


if __name__ == '__main__':
    unittest.main()
