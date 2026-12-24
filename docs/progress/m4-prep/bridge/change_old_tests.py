#!/usr/bin/env python3
"""The existing pgTAP files the bridge changes by name (bridge.md section 10), as exact replacements.

  python change_old_tests.py <checkout with supabase/>      edits supabase/tests/*.test.sql in place

Every replacement must find its text the stated number of times, else it stops: then the test has moved and must be read."""
import pathlib, re, sys
from assemble_tests import HELPER

T = pathlib.Path(sys.argv[1]) / 'supabase/tests'
FNS = {'sweep_pending_mirror': 'trace_worker', 'sweep_pending_scoring': 'trace_quality_worker', 'sweep_pending_integrity': 'trace_integrity_worker'}


def change(name, edits, plus=0, helper_before=None):
    p = T / f'{name}.test.sql'
    s = p.read_text(encoding='utf-8')
    for old, new, n in edits:
        if s.count(old) != n:
            sys.exit(f'{name}: {s.count(old)} times, not {n}: {old[:80]!r}')
        s = s.replace(old, new)
    if helper_before:
        assert s.count(helper_before) >= 1, (name, helper_before)
        s = s.replace(helper_before, HELPER + helper_before, 1)
    if plus:
        s = re.sub(r'select plan\((\d+)\);', lambda m: f'select plan({int(m[1]) + plus});', s, count=1)
    p.write_text(s, encoding='utf-8', newline='\n')
    print('changed', name)


def each(line):
    """One assertion on the old function becomes one per new function."""
    return ''.join(line.replace('private.sweep_pending(', f'private.{f}(').replace("'sweep_pending: ", f"'{f}: ") for f in FNS)


# rls_d1_sweep: rights and shape per function, the lists taken in turn.
p = T / 'rls_d1_sweep.test.sql'
lines = p.read_text(encoding='utf-8').split('\n')
out, plus = [], 0
for l in lines:
    if "'private.sweep_pending(integer)'" in l and l.startswith('select'):
        new = each(l + '\n').rstrip('\n').split('\n')
        for i, (f, role) in enumerate(FNS.items()):
            new[i] = new[i].replace("'postgres,trace_worker'", f"'postgres,{role}'").replace('the owner and trace_worker only', f'the owner and {role} only')
            if 'no other role may execute it' in new[i]:
                others = [r for r in ('trace_worker', 'trace_quality_worker', 'trace_integrity_worker') if r != role]
                new[i] = new[i].replace("'trace_quality_worker', 'trace_integrity_worker'", ', '.join(f"'{r}'" for r in others))
        out += new
        plus += 2
    elif 'cannot call it' in l:
        who = re.search(r"'sweep_pending: (\w+) cannot", l)[1]
        new = [l.replace('private.sweep_pending(', f'private.{f}(').replace("'sweep_pending: ", f"'{f}: ") for f, role in FNS.items() if role != who]
        out += new
        plus += len(new) - 1
    else:
        out.append(l.replace('private.sweep_pending(', 'pg_temp.sweep_pending(') if l.startswith('select') else l)
s = '\n'.join(out)
s = re.sub(r'select plan\((\d+)\);', lambda m: f'select plan({int(m[1]) + plus});', s, count=1)
mark = "select ok((select to_regprocedure('private.sweep_pending_mirror(integer)')"
assert s.count(mark) == 1
s = s.replace(mark, HELPER + mark)
p.write_text(s, encoding='utf-8', newline='\n')
print('changed rls_d1_sweep, plan +', plus)

result = "select is((select pg_get_function_result(p.oid) from pg_catalog.pg_proc as p where p.oid = 'private.sweep_pending(integer)'::regprocedure), 'TABLE(org_id uuid, session_id uuid, ruleset_version_id uuid, stage text)', 'the result is unchanged (sweep.ts reads it)');\n"
rights = "select is((select count(*)::int from unnest(array['anon', 'authenticated', 'service_role', 'trace_api', 'trace_candidate', 'trace_quality_worker', 'trace_integrity_worker', 'trace_messaging_worker']) as r where has_function_privilege(r, 'private.sweep_pending(integer)', 'EXECUTE')), 0, 'DB2-5: the recreated function is callable by trace_worker only');\n"
denied = "'trace_api', 'trace_candidate', 'trace_quality_worker', 'trace_integrity_worker', 'trace_authoring_worker', 'trace_admin_worker', 'trace_messaging_worker']) as r where pg_temp.mark(r, 'A', 'n1', 'session_mirror') !~ '^42501 permission denied'"
change('rls_m3a_sweep', [
    (result, each(result), 1),
    (rights, ''.join(rights.replace('private.sweep_pending(', f'private.{f}(').replace("'trace_quality_worker', 'trace_integrity_worker'", ', '.join(f"'{r}'" for r in FNS.values() if r != role)).replace('callable by trace_worker only', f'callable by {role} only: {f}') for f, role in FNS.items()), 1),
    ('from private.sweep_pending(', 'from pg_temp.sweep_pending(', 6),
    # W1-14: the two scoring roles may mark their own side's stages now.
    ("'EXECUTE')), 'trace_worker', 'W1-14: only trace_worker may call sweep_mark')", "'EXECUTE')), 'trace_integrity_worker,trace_quality_worker,trace_worker', 'W1-14, M4 B-6: trace_worker and the two scoring roles may call sweep_mark')", 1),
    (denied, denied.replace("'trace_quality_worker', 'trace_integrity_worker', ", ''), 1),
], plus=4, helper_before='-- stages(key): what the sweep lists')
for f in ('rls_m3b_status', 'rls_m3b_withdrawal'):
    n = (T / f'{f}.test.sql').read_text(encoding='utf-8').count('from private.sweep_pending(500)')
    change(f, [('from private.sweep_pending(500)', 'from pg_temp.sweep_pending(500)', n)],
           helper_before={'rls_m3b_status': 'create temp table swept', 'rls_m3b_withdrawal': 'create temp table oswept'}[f])
change('rls_d1_candidate_denied', [('grant execute on function private.sweep_pending(integer) to trace_candidate;', 'grant execute on function private.sweep_pending_mirror(integer) to trace_candidate;', 1),
                                   ("'private.sweep_pending(p_limit integer)'", "'private.sweep_pending_mirror(p_limit integer)'", 1)])
sweep = "select matches(pg_temp.try($$select * from private.sweep_pending(1)$$), '^42501 permission denied for function', 'functions: not the sweep');\n"
change('rls_m3a_candidate_denied', [(sweep, ''.join(sweep.replace('sweep_pending(1)', f'{f}(1)').replace('not the sweep', f'not {f}') for f in FNS), 1)], plus=2)
change('rls_d1_invariants', [("'mirror_session', 'sweep_pending',", "'mirror_session', 'sweep_pending_mirror', 'sweep_pending_scoring', 'sweep_pending_integrity',", 1)])
change('rls_m3b_bodies_live', [("'private.seed_org', 'private.sweep_pending',", "'private.seed_org',", 1), ('m3b_candidate:15', 'm3b_candidate:14', 1)])
# rls_roles: here only the lists move; the split into two files (bridge.md section 9) is the M4 lead's.
change('rls_roles', [
    ("'section_pool_snapshot', 'sections', 'session_items', 'sessions', 'test_versions'], 'tables: trace_quality_worker", "'section_pool_snapshot', 'sections', 'session_facts:write', 'session_items', 'sessions', 'test_versions'], 'tables: trace_quality_worker", 1),
    ("'results:write', 'ruleset_versions', 'sessions', 'signals:write']", "'results:write', 'ruleset_versions', 'session_facts', 'sessions', 'signals:write']", 1),
    ("array['blueprint_valid', 'mcq_options_valid',", "array['blueprint_valid', 'follow_ups_valid', 'mcq_options_valid',", 1),
    ("'signal_settings_valid', 'valid_roles'], 'EXECUTE: authenticated", "'signal_settings_valid', 'typing_benchmark_valid', 'valid_roles'], 'EXECUTE: authenticated", 1),
    ("'trace_authoring_worker.fail_stranded_ai_draft_jobs',", "'trace_authoring_worker.fail_stranded_ai_draft_jobs', 'trace_authoring_worker.follow_ups_valid',", 1),
    ("'trace_authoring_worker.param_spec_valid',", "'trace_authoring_worker.param_spec_valid', 'trace_authoring_worker.typing_benchmark_valid',", 1),
    ("'trace_integrity_worker.session_withdrawn',", "'trace_integrity_worker.session_withdrawn', 'trace_integrity_worker.sweep_mark', 'trace_integrity_worker.sweep_pending_integrity',", 1),
    ("'trace_quality_worker.session_withdrawn',", "'trace_quality_worker.session_withdrawn', 'trace_quality_worker.sweep_mark', 'trace_quality_worker.sweep_pending_scoring',", 1),
    ("'trace_worker.sweep_pending']", "'trace_worker.sweep_pending_mirror']", 1),
])

# The new column sessions.probe_answered in exact lists: written by the mirror, read by the scoring worker, by nobody else.
ALL = 'pg_temp.allowed() || pg_temp.m3b() || pg_temp.counters()'
change('rls_m3a_sessions', [
    (f"pg_temp.sorted({ALL}), 'columns: sessions holds exactly", f"pg_temp.sorted({ALL} || 'probe_answered'::text), 'columns: sessions holds exactly", 1),
    ("array['id', 'org_id', 'ruleset_version_id', 'state', 'test_version_id'], 'S: trace_quality_worker is unchanged'", "array['id', 'org_id', 'probe_answered', 'ruleset_version_id', 'state', 'test_version_id'], 'S: trace_quality_worker reads one column more (M4 B-9)'", 1),
    (f"pg_temp.sorted({ALL}), 'S: trace_worker reads every column'", f"pg_temp.sorted({ALL} || 'probe_answered'::text), 'S: trace_worker reads every column'", 1),
    (f"unnest({ALL}) as x where x not in", f"unnest({ALL} || 'probe_answered'::text) as x where x not in", 1),
    ("'outages_near_threshold', 'paused_edit_refusals', 'relogin_count', 'server_deadline_at', 'state'", "'outages_near_threshold', 'paused_edit_refusals', 'probe_answered', 'relogin_count', 'server_deadline_at', 'state'", 1),
])
# session_items.assessable is closed to staff on purpose (M5-11): one column that `authenticated` does not read.
change('rls_m3b_items_voice', [("'authenticated:0 trace_quality_worker:0', 'S: every earlier column stays readable for staff and the quality worker'", "'authenticated:1 trace_quality_worker:0', 'S: every earlier column stays readable for staff and the quality worker; assessable (M4) is not for staff'", 1)])
change('rls_m3b_sessions', [
    ("'trace_integrity_worker:job_org_id,session_withdrawn:0:false trace_quality_worker:job_org_id,session_withdrawn:0:false', 'USAGE on private opens two functions", "'trace_integrity_worker:job_org_id,session_withdrawn,sweep_mark,sweep_pending_integrity:0:false trace_quality_worker:job_org_id,session_withdrawn,sweep_mark,sweep_pending_scoring:0:false', 'USAGE on private opens four functions", 1),
    ("'grader_runs_guard integrity_cards_guard integrity_results_guard quality_scores_pin_cutoff', 'the four guards ask", "'grader_runs_guard integrity_cards_guard integrity_results_guard quality_scores_pin_cutoff session_facts_guard', 'the five guards ask", 1),
])
