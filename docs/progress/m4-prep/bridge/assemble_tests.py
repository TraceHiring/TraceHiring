#!/usr/bin/env python3
"""Builds the pgTAP files of the bridge: the fixture part of an existing test file plus tests/<name>.body.sql.draft.

  python assemble_tests.py <checkout with supabase/> <out dir>

`-- fixture: <file> <from>-<to>` on the first line names the lines taken over. plan() is counted by pgTAP itself
(no_plan), so the M4 lead writes the number in when the files become real."""
import pathlib, re, sys

here = pathlib.Path(__file__).parent
SEED_HASH = (here / 'tests/seed_hash.txt').read_text().strip() if (here / 'tests/seed_hash.txt').exists() else 'not recorded'
HELPER = """-- sweep_pending(n): the three lists taken in turn, as the jobs cron does since the bridge (workers/jobs/src/sweep/pending.ts).
create function pg_temp.sweep_pending(p_limit int)
returns table (org_id uuid, session_id uuid, ruleset_version_id uuid, stage text)
language sql stable security definer set search_path = ''
as $$
  select q.org_id, q.session_id, q.ruleset_version_id, q.stage
  from (
    select * from private.sweep_pending_mirror(p_limit) with ordinality as a(org_id, session_id, ruleset_version_id, stage, rn)
    union all select * from private.sweep_pending_scoring(p_limit) with ordinality as b(org_id, session_id, ruleset_version_id, stage, rn)
    union all select * from private.sweep_pending_integrity(p_limit) with ordinality as c(org_id, session_id, ruleset_version_id, stage, rn)
  ) as q
  order by q.rn, q.stage
  limit greatest(coalesce(p_limit, 0), 0)
$$;
grant execute on function pg_temp.sweep_pending(int) to public;
"""
if __name__ == '__main__':
    root, out = pathlib.Path(sys.argv[1]) / 'supabase', pathlib.Path(sys.argv[2])
    old = (root / 'migrations/20261222120000_m3b_candidate.sql').read_text(encoding='utf-8')
    old = re.search(r'function private\.sweep_pending\(p_limit int\).*?as \$\$\n(.*?)\n\$\$;', old, re.S).group(1)
    for f in sorted((here / 'tests').glob('*.body.sql.draft')):
        first, body = f.read_text(encoding='utf-8').split('\n', 1)
        name, a, b = re.fullmatch(r'-- fixture: (\S+) (\d+)-(\d+)', first).groups()
        lines = (root / f'tests/{name}.test.sql').read_text(encoding='utf-8').split('\n')[int(a) - 1:int(b)]
        fixture = '\n'.join(l for l in lines if not l.startswith('select plan('))
        at = fixture.index('begin;') + 6
        fixture = fixture[:at] + '\nselect * from no_plan();' + fixture[at:]
        body = body.replace('@@OLD_BODY@@', old).replace('@@HELPER@@', HELPER).replace('@@SEED_HASH@@', SEED_HASH)
        (out / f.name.replace('.body.sql.draft', '.test.sql')).write_text(fixture + '\n' + body, encoding='utf-8', newline='\n')
        print(f.name)
    for f in (here / 'tests').glob('*.test.sql.draft'):
        (out / f.name.removesuffix('.draft')).write_text(f.read_text(encoding='utf-8'), encoding='utf-8', newline='\n')
        print(f.name)
