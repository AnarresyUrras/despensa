"""Maintain PR descriptions from repository metadata and actual CI evidence.

This script runs only from the trusted default branch in the write-enabled
workflow. PR content and workflow logs are data, never executable code.
"""

import json
import os
import re
import subprocess
from pathlib import Path
from urllib.parse import urlencode

START = '<!-- pr-description:auto:start -->'
END = '<!-- pr-description:auto:end -->'
CI_START = '<!-- pr-description:ci:start -->'
CI_END = '<!-- pr-description:ci:end -->'
UNKNOWN = 'Not recorded'
ANSI = re.compile(r'\x1b\[[0-?]*[ -/]*[@-~]')


def api(path, *, paginate=False, body=None, raw=False):
    command = ['gh', 'api', '--method', 'PATCH' if body is not None else 'GET', path]
    if paginate:
        command += ['--paginate', '--slurp']
    if body is not None:
        command += ['--input', '-']
    result = subprocess.run(command, input=json.dumps(body) if body is not None else None,
                            text=True, encoding='utf-8', errors='replace',
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False)
    if result.returncode:
        # Avoid echoing untrusted server messages or request content to logs.
        raise RuntimeError(f'GitHub API request failed (exit {result.returncode})')
    if raw:
        return result.stdout
    value = json.loads(result.stdout)
    return [item for page in value for item in page] if paginate else value


def query(path, **params):
    return f'{path}?{urlencode(params)}'


def neutralize_closing_references(value):
    # Copied issue text and commit subjects must not close unrelated issues.
    return re.sub(r'\b((?:closes?|fix(?:es|ed)?|resolves?))\s+#(\d+)\b',
                  r'\1 issue \2', str(value), flags=re.I)


def one_line(value, limit=350):
    # Avoid injecting Markdown headings or managed section markers.
    return ' '.join(neutralize_closing_references(value).replace('<!--', '&lt;!--').replace('-->', '--&gt;').split())[:limit]


def section(body, headings):
    match = re.search(r'^##\s+(?:' + '|'.join(map(re.escape, headings)) + r')\s*\n(.*?)(?=^##\s|\Z)',
                      body or '', re.M | re.S | re.I)
    if not match:
        return ''
    # Do not let issue text accidentally introduce automation markers.
    return neutralize_closing_references(match.group(1)).strip().replace('<!--', '&lt;!--').replace('-->', '--&gt;')[:2500]


def issue_reference(pr, commits):
    # Explicit closing/link references take precedence over title/commit suffixes.
    sources = [pr.get('title', ''), pr.get('body') or '']
    sources += [c['commit']['message'] for c in commits]
    closing = set()
    references = set()
    for value in sources:
        closing.update(int(n) for n in re.findall(r'\b(?:closes?|fix(?:es|ed)?|resolves?)\s+#(\d+)\b', value, re.I))
        references.update(int(number) for pair in re.findall(r'\brefs?\s+#(\d+)\b|\(#(\d+)\)', value, re.I) for number in pair if number)
    if len(closing) == 1:
        return next(iter(closing)), 'Closes'
    if closing:
        return None, None
    if len(references) == 1:
        return next(iter(references)), 'Refs'
    return None, None


def find_issue(repo, pr, commits):
    number, verb = issue_reference(pr, commits)
    if number is None:
        # Repository convention: e.g. ci/DEV-05-dependabot-grouping.
        match = re.search(r'\b([A-Z]+-\d+)\b', pr['head']['ref'])
        if match:
            result = api(query('search/issues', q=f'repo:{repo} is:issue "{match.group(1)}" in:title', per_page=20))
            hits = [i for i in result['items'] if re.search(r'\[' + re.escape(match.group(1)) + r'\]', i['title'], re.I)]
            if len(hits) == 1:
                number, verb = hits[0]['number'], 'Refs'
    if number is None:
        return None, None
    try:
        issue = api(f'repos/{repo}/issues/{number}')
    except RuntimeError:
        return None, None
    return (None, None) if 'pull_request' in issue else (issue, verb)


def parse_logs(log):
    log = ANSI.sub('', log)
    tests = re.findall(r'\bTests\s+(\d+\s+[^\r\n]*?\(\d+\))\s*$', log, re.M)
    files = re.findall(r'\bTest Files\s+(\d+\s+[^\r\n]*?\(\d+\))\s*$', log, re.M)
    lint = re.findall(r'\b\d+ problems? \(\d+ errors?, \d+ warnings?\)', log)
    return {'tests': tests[-1] if tests else None,
            'files': files[-1] if files else None,
            'lint': lint[-1] if lint else None}


def ci_evidence(repo, sha, event):
    runs = api(query(f'repos/{repo}/actions/workflows/ci.yml/runs', head_sha=sha, event=event, per_page=30))['workflow_runs']
    runs = [r for r in runs if r['head_sha'] == sha and r['event'] == event]
    if not runs:
        return {'status': 'Pending (no matching CI run)', 'tests': 'Pending', 'lint': 'Pending', 'build': 'Pending', 'install': 'Pending'}
    run = max(runs, key=lambda r: (r['created_at'], r['id']))
    link = f"[CI #{run['run_number']}]({run['html_url']})"
    if run['status'] != 'completed':
        return {'status': f"{run['status']} — {link}", 'tests': 'Pending', 'lint': 'Pending', 'build': 'Pending', 'install': 'Pending'}
    jobs = api(query(f'repos/{repo}/actions/runs/{run["id"]}/jobs', filter='latest', per_page=100))['jobs']
    job = next((j for j in jobs if j['name'] == 'test'), None)
    steps = {s['name']: s.get('conclusion') for s in job.get('steps', [])} if job else {}
    def step(name):
        return {'success': 'Passed', 'failure': 'Failed', 'skipped': 'Skipped',
                'cancelled': 'Cancelled'}.get(steps.get(name), UNKNOWN)
    try:
        parsed = parse_logs(api(f'repos/{repo}/actions/jobs/{job["id"]}/logs', raw=True)) if job else {}
    except RuntimeError:
        parsed = {}
    tests = step('Tests')
    if parsed.get('tests') and tests in ('Passed', 'Failed'):
        tests = f"{tests} — {parsed['tests']}" + (f"; files: {parsed['files']}" if parsed.get('files') else '')
    lint = step('Lint')
    if parsed.get('lint') and lint in ('Passed', 'Failed'):
        # CI currently uses continue-on-error. The summary is authoritative.
        lint = parsed['lint'] + (' (step failed)' if lint == 'Failed' else '')
    elif lint == 'Passed':
        lint = 'Step completed; error count not recorded (lint may be non-blocking)'
    return {'status': f"{run.get('conclusion') or UNKNOWN} — {link}",
            'tests': tests, 'lint': lint, 'build': step('Build'), 'install': step('Run npm ci')}


def managed(start, end, content):
    return f'{start}\n{content.strip()}\n{end}'


def replace_or_append(body, start, end, content):
    block = managed(start, end, content)
    pattern = re.compile(re.escape(start) + r'.*?' + re.escape(end), re.S)
    if pattern.search(body):
        return pattern.sub(lambda _: block, body, count=1)
    return (body.rstrip() + '\n\n' + block).strip()


def is_template(body, template):
    body = body.strip()
    return not body or body == template.strip() or (
        '## Changelog' in body and body[body.index('## Changelog'):].strip() == template.strip())


def ci_section(ci, sha):
    return '\n'.join(['## Latest CI validation', '', f'- **Commit:** `{sha[:12]}`',
                      f'- **CI:** {ci["status"]}', f'- **Dependency installation:** {ci["install"]}',
                      f'- **Full test suite after changes:** {ci["tests"]}',
                      f'- **Lint:** {ci["lint"]}', f'- **Build:** {ci["build"]}'])


def description(pr, issue, verb, commits, files, ci, baseline):
    issue_body = (issue.get('body') or '') if issue else ''
    classification = ', '.join(label['name'].removeprefix('type: ') for label in (issue or {}).get('labels', []) if label['name'].startswith('type: ')) or UNKNOWN
    number = f"#{issue['number']}" if issue else 'No unambiguous linked issue found'
    problem = section(issue_body, ['Problem', 'Background', 'Context']) or one_line((issue or pr)['title'])
    subjects = '\n'.join('- ' + one_line(c['commit']['message'].split('\n')[0]) for c in commits[:30]) or '- No commit summaries available.'
    changes = '\n'.join(f"- `{one_line(f['filename']).replace('`', '')}` — {f['status']} (+{f['additions']}/−{f['deletions']})" for f in files[:50]) or '- No changed files reported.'
    if len(files) > 50:
        changes += f'\n- {len(files) - 50} additional changed files (see Files changed).'
    test_files = [f['filename'] for f in files if re.search(r'(^|/)(tests?|__tests__)/|\.(test|spec)\.', f['filename'])]
    scenarios = ('Changed test files (scenario details not inferred):\n' + '\n'.join('- `' + one_line(f).replace('`', '') + '`' for f in test_files[:20])) if test_files else 'No test-specific file changes detected; scenario-level evidence not recorded.'
    scope = section(issue_body, ['Out of scope']) or 'No additional findings recorded.'
    link = f'{verb} #{issue["number"]}' if issue else 'No closing reference inferred.'
    return f'''## Changelog

- **Date:** {pr['created_at'][:10]}
- **Developer:** {one_line(pr['user']['login'])}
- **Issue type:** {classification}
- **Related issue:** {number}

## Problem

{problem}

## Solution

Commit summaries:
{subjects}

Changed files:
{changes}

## Tests

- **New automated tests added:** Exact count not recorded; {len(test_files)} test file(s) changed.
- **Existing tests before changes:** {baseline}
- **Regression tests before fix (RED):** {UNKNOWN}
- **Regression tests after fix (GREEN):** {UNKNOWN}
- **Full test suite after changes:** {ci['tests']}
- **Lint:** {ci['lint']}
- **Build:** {ci['build']}
- **Dependency installation:** {ci['install']}
- **CI:** {ci['status']}
- **Validated commit:** `{pr['head']['sha'][:12]}`

### Covered scenarios

{scenarios}

## Out of scope

{scope}

---

{link}'''


def target_numbers(repo, event_name, event):
    if event_name == 'pull_request_target':
        return [event['pull_request']['number']]
    if event_name == 'workflow_dispatch':
        return [int(event['inputs']['pr_number'])]
    run = event['workflow_run']
    if run['event'] != 'pull_request' or (run.get('head_repository') or {}).get('full_name') != repo:
        return []
    owner = repo.split('/')[0]
    prs = api(query(f'repos/{repo}/pulls', state='open', head=f'{owner}:{run["head_branch"]}', per_page=100), paginate=True)
    return [p['number'] for p in prs if p['head']['sha'] == run['head_sha']]


def update_pr(repo, number, event_name, event, template):
    url = f'repos/{repo}/pulls/{number}'
    pr = api(url)
    if pr['state'] != 'open' or (pr['head'].get('repo') or {}).get('full_name') != repo:
        return
    sha = pr['head']['sha']
    if event_name == 'workflow_run' and sha != event['workflow_run']['head_sha']:
        return
    body = pr.get('body') or ''
    ci = ci_evidence(repo, sha, 'pull_request')
    # Preserve release notes, completed human descriptions, and all text outside
    # the managed region. A fresh template is generated once and maintained.
    if (START in body and END in body) or (is_template(body, template) and pr['user'].get('type') != 'Bot'):
        commits = api(query(f'{url}/commits', per_page=100), paginate=True)
        files = api(query(f'{url}/files', per_page=100), paginate=True)
        issue, verb = find_issue(repo, pr, commits)
        baseline_ci = ci_evidence(repo, pr['base']['sha'], 'push')
        baseline = (f"Base `{pr['base']['sha'][:12]}` — {baseline_ci['tests']} ({baseline_ci['status']})"
                    if not baseline_ci['tests'].startswith('Pending') else 'Not recorded for current base commit')
        generated = description(pr, issue, verb, commits, files, ci, baseline)
        # Keep notes preceding a pristine template; only replace the template itself.
        original = body if START in body else (body[:body.index('## Changelog')].strip() if '## Changelog' in body else '')
        new_body = replace_or_append(original, START, END, generated)
    else:
        new_body = replace_or_append(body, CI_START, CI_END, ci_section(ci, sha))
    if new_body == body:
        return
    latest = api(url)
    if latest['state'] != 'open' or latest['head']['sha'] != sha or (latest.get('body') or '') != body:
        print(f'PR #{number} changed while preparing the description; skipped to avoid overwriting it.')
        return
    api(url, body={'body': new_body})
    print(f'PR #{number}: description updated.')


def main():
    repo = os.environ['GITHUB_REPOSITORY']
    event_name = os.environ['GITHUB_EVENT_NAME']
    event = json.loads(Path(os.environ['GITHUB_EVENT_PATH']).read_text(encoding='utf-8'))
    template = Path('.github/PULL_REQUEST_TEMPLATE.md').read_text(encoding='utf-8')
    for number in target_numbers(repo, event_name, event):
        update_pr(repo, number, event_name, event, template)


if __name__ == '__main__':
    main()
