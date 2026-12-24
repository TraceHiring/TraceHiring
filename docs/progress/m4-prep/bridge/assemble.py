#!/usr/bin/env python3
"""Turns the two SQL drafts into migration files: every [body] is derived from the newest migration that defines it.

  python assemble.py <checkout with supabase/migrations> <out dir> [timestamp-1 timestamp-2]

Used on 2026-12-23 against 94e1f6e4, c24ed2f5 and 80f5eda1 (the same SQL); run on a scratch server: bridge.md section 13. The M4 lead runs it
again on the day: a replacement that no longer finds its text stops with an error, and then the body changed and must be read."""
import pathlib, re, sys

root, out = pathlib.Path(sys.argv[1]) / 'supabase/migrations', pathlib.Path(sys.argv[2])
ts = sys.argv[3:5] if len(sys.argv) > 4 else ['20261224200000', '20261224201000']  # newer than M3b's 20261224130000, with room
here = pathlib.Path(__file__).parent


def newest(fn):
    """The whole `create function` statement of private.<fn>, from the newest migration that has one."""
    found = None
    for f in sorted(root.glob('*.sql')):
        text = f.read_text(encoding='utf-8')
        for m in re.finditer(r'^create (?:or replace )?function private\.' + fn + r'\(.*?^\$\$;\n', text, re.M | re.S):
            found = (f.name, m.group(0))
    if found is None:
        sys.exit(f'{fn}: not found')
    return found


def derive(fn, changes, marker_m3b=True):
    name, body = newest(fn)
    for old, new in changes:
        if body.count(old) != 1:
            sys.exit(f'{fn}: {body.count(old)} times in {name}: {old[:70]!r}')
        body = body.replace(old, new)
    body = re.sub(r'^create (or replace )?function', 'create or replace function', body)
    first = f'-- m3b:{fn}\n'
    if marker_m3b:
        assert body.count(first) == 1, fn
        body = body.replace(first, first + f'-- m4:{fn}\n')
    else:
        body = body.replace('as $$\n', f'as $$\n-- m4:{fn}\n', 1)
    return f'-- {fn} (from {name[:14]}).\n{body}'


_, seed = newest('seed_org')
rules = re.search(r"  v_rules jsonb := .*?;\n(?=  v_criteria)", seed, re.S).group(0)
criteria = re.search(r"  v_criteria jsonb := .*?;\n(?=begin)", seed, re.S).group(0)
inserts = re.search(r"  -- content_sha256 = SHA-256.*?insert into public\.rubric_versions.*?on conflict do nothing;\n", seed, re.S).group(0)
bodies = {
    'seed_org': derive('seed_org', [
        (rules, ''), (criteria, ''),
        (inserts, '  perform private.seed_org_integrity(p_org_id);\n  perform private.seed_org_quality(p_org_id);\n')]),
    'sweep_mark': derive('sweep_mark', [(
        "raise exception 'TRACE_GUARD: too many sweep marks' using errcode = '22023';\n  end if;\n",
        """raise exception 'TRACE_GUARD: too many sweep marks' using errcode = '22023';
  end if;
  if (current_setting('role') = 'trace_quality_worker' and exists (
    select 1 from jsonb_to_recordset(p_marks) as x(stage text)
    where x.stage is null or x.stage not in ('quality_score', 'scoring_fast', 'transcribe', 'grade', 'probe_check',
      'speaking', 'scoring_final')
  )) or (current_setting('role') = 'trace_integrity_worker' and exists (
    select 1 from jsonb_to_recordset(p_marks) as x(stage text)
    where x.stage is null or x.stage not in ('integrity_band', 'media_check', 'match_keys', 'match_compare')
  )) then
    raise exception 'TRACE_GUARD: a worker marks the stages of its own side' using errcode = '42501';
  end if;
""")], marker_m3b=False),
    'responses_guard': derive('responses_guard', [("(v_format = 'written') is distinct", "(v_format in ('written', 'typing')) is distinct")]),
    'test_versions_guard': derive('test_versions_guard', [
        ("    or new.notice_version_id is distinct from old.notice_version_id then",
         """    or (new.notice_version_id is distinct from old.notice_version_id
      and not (old.status = 'draft' and new.status = 'draft'
        and current_setting('trace.bundle_move', true) is not distinct from new.id::text)) then"""),
        ("  v_catalog text;\n", "  v_catalog text;\n  v_bundle text;\n"),
        ("select r.band_rule_version_id, r.settings, r.catalog_version into v_band, v_settings, v_catalog",
         "select r.band_rule_version_id, r.settings, r.catalog_version, r.integrity_bundle\n    into v_band, v_settings, v_catalog, v_bundle"),
        ("""    -- TestPackageV3 = v2 plus the voice kind (B-15); a version without a voice section stays v2.
    new.package_version := case when exists (""",
         """    if exists (
      select 1 from public.sections as s
      where s.org_id = new.org_id and s.test_version_id = new.id and s.format = 'typing'
    ) and v_bundle is distinct from 'b2' then
      raise exception 'TRACE_GUARD: a typing section needs the current integrity settings' using errcode = '42501';
    end if;
    -- TestPackageV3 = v2 plus the voice kind (B-15); a version without a voice section stays v2. Bundle b2 is package 4,
    -- whatever its sections are (M4, ruling B-7).
    new.package_version := case when v_bundle = 'b2' then 4 when exists ("""),
    ]),
    'test_versions_snapshot_digest': derive('test_versions_snapshot_digest', [('not in (2, 3)', 'not in (2, 3, 4)')]),
}
two = (here / '2_m4_bridge.sql.draft').read_text(encoding='utf-8')
for line, fn in [('-- [body] private.seed_org ', 'seed_org'), ('-- [body] The same text', 'sweep_mark'),
                 ('-- [body] One line changes:', 'responses_guard'), ('-- [body] Three changes:', 'test_versions_guard'),
                 ('-- [body] private.test_versions_snapshot_digest', 'test_versions_snapshot_digest')]:
    assert two.count(line) == 1, line
    at = two.index(line)
    end = re.compile(r'^(?!--)', re.M).search(two, at).start()  # the note is replaced by the body it describes
    two = two[:at] + bodies[fn] + two[end:]
out.mkdir(parents=True, exist_ok=True)
(out / f'{ts[0]}_m4_bridge_enums.sql').write_text((here / '1_m4_bridge_enums.sql.draft').read_text(encoding='utf-8'), encoding='utf-8', newline='\n')
(out / f'{ts[1]}_m4_bridge.sql').write_text(two, encoding='utf-8', newline='\n')
print('written', out)
