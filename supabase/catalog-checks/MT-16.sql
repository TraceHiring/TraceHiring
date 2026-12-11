-- MT-16 (spec specs/m3a-session-authority.md §4.4 (b), §1.6 DB-15 and SEC-6, invariant I-M3a-7): the candidate boundary.
-- The candidate gateway proves who the candidate is by writing request.jwt.claims, which any code that runs as
-- trace_candidate could write again, so nothing that trace_candidate can reach may build SQL or set a configuration
-- parameter.
--   Roots: every function trace_candidate may EXECUTE in the four schemas, and every table, view or partition there it
--     holds a table or column privilege on (its policies, triggers, CHECKs, defaults, index expressions, view rules).
--   Closure: from a function, every function it calls and every table it writes (INSERT, UPDATE, DELETE, MERGE or
--     TRUNCATE, so that table's triggers, CHECKs, defaults and index expressions run), then so on. plpgsql and quoted SQL
--     bodies are not in pg_depend, so calls and writes are found by schema-qualified name in the body, without comments
--     and quotes, in lower case. A function whose search path is not pinned to the empty one, or whose body is stored
--     parsed (BEGIN ATOMIC, printed here without the names on the search path), may name a public object without its
--     schema, so for it bare names are looked up in public too. Code in pg_catalog, auth and extensions is not followed.
--   In the closure:
--   dynamic_sql: the body holds the word execute, or a dblink call.
--   set_config: the body calls set_config or names pg_settings.
--   set_statement: a SET or RESET statement (at the start of the body or of a statement).
--   request_guc: the body names a parameter of the request. family, such as request.jwt.claims.
--   proconfig: the function carries a setting other than search_path = '' (a search_path that is not empty included).
--   And, whatever the closure:
--   gateway_grant: candidate_gateway_login or trace_candidate_gateway holds a privilege of its own on a table, view,
--     sequence, column or function of any schema. They reach data only as trace_candidate.
--   api_set_role: trace_api can SET ROLE trace_candidate, so the api's own path could act as any candidate (A-17).
-- A quoted literal is kept in the body, so a word inside a message counts: reword the message. An exception needs a row,
-- with its reason, in the allow-list below. A role that does not exist (the login, on a local stack) is ignored.
-- The semicolon is written chr(59): no check file holds one (README rule 1).
with recursive allowed (branch, function_name, reason) as (
  values
    ('request_guc'::text, 'private.cand_org_id()'::text, 'a claim reader: it only reads the claims'::text),
    ('request_guc', 'private.cand_invitation_id()', 'a claim reader: it only reads the claims'),
    ('request_guc', 'private.cand_candidate_id()', 'a claim reader: it only reads the claims'),
    ('request_guc', 'private.cand_typ()', 'a claim reader: it only reads the claims')
),
candidate as (
  select r.oid
  from pg_roles as r
  where r.rolname = 'trace_candidate'
),
scope_schema as (
  select n.oid, n.nspname
  from pg_namespace as n
  where n.nspname in ('public', 'private', 'quality', 'integrity')
),
scope_function as (
  select
    p.oid,
    n.nspname,
    p.proname,
    p.proconfig,
    format('%I.%I(%s)', n.nspname, p.proname, pg_get_function_identity_arguments(p.oid)) as qualified_name,
    p.prosqlbody is not null or not (coalesce(p.proconfig, '{}') @> array['search_path=""']) as bare_names,
    lower(replace(
      case
        when l.lanname in ('c', 'internal') then ''
        else regexp_replace(
          coalesce(pg_get_function_sqlbody(p.oid), p.prosrc),
          '(''(?:[^'']|'''')*''|"(?:[^"]|"")*")|--[^\n]*|/\*(?:[^*]|\*+[^*/])*\*+/',
          '\1 ',
          'g'
        )
      end,
      '"', ''
    )) as src
  from pg_proc as p
  join scope_schema as n on n.oid = p.pronamespace
  join pg_language as l on l.oid = p.prolang
),
scope_relation as (
  select c.oid, n.nspname, c.relname, c.relkind
  from pg_class as c
  join scope_schema as n on n.oid = c.relnamespace
  where c.relkind in ('r', 'p', 'v', 'm', 'f')
),
-- Edges out of a function.
call_token as (
  select distinct f.oid, m.t[1] as nspname, m.t[2] as name
  from scope_function as f
  cross join lateral regexp_matches(
    f.src, '(?:\m(public|private|quality|integrity)\s*\.\s*)?\m([a-z_][a-z0-9_$]*)\s*\(', 'g'
  ) as m (t)
  where m.t[1] is not null or f.bare_names
),
write_token as (
  select distinct f.oid, m.t[1] as nspname, m.t[2] as name
  from scope_function as f
  cross join lateral regexp_matches(
    f.src,
    '\m(?:insert\s+into|merge\s+into|delete\s+from|update|truncate(?:\s+table)?)\s+(?:only\s+)?'
      || '(?:(public|private|quality|integrity)\s*\.\s*)?([a-z_][a-z0-9_$]*)',
    'g'
  ) as m (t)
  where m.t[1] is not null or f.bare_names
),
name_token as (
  select distinct f.oid, m.t[1] as nspname, m.t[2] as name
  from scope_function as f
  cross join lateral regexp_matches(
    f.src, '(?:\m(public|private|quality|integrity)\s*\.\s*)?\m([a-z_][a-z0-9_$]*)\M', 'g'
  ) as m (t)
  where m.t[1] is not null or f.bare_names
),
edge (from_kind, from_oid, to_kind, to_oid) as (
  select 'f'::text, t.oid, 'f'::text, f.oid
  from call_token as t
  join scope_function as f on f.proname = t.name and f.nspname = coalesce(t.nspname, 'public')
  union
  select 'f', t.oid, 'r', r.oid
  from write_token as t
  join scope_relation as r on r.relname = t.name and r.nspname = coalesce(t.nspname, 'public')
  union
  -- A view a function reads.
  select 'f', t.oid, 'r', r.oid
  from name_token as t
  join scope_relation as r on r.relname = t.name and r.nspname = coalesce(t.nspname, 'public')
  where r.relkind in ('v', 'm')
  union
  -- A trigger of a relation.
  select 'r', t.tgrelid, 'f', t.tgfoid
  from pg_trigger as t
  where not t.tgisinternal
  union
  -- A function in a CHECK, a default or a generated column, an index expression or predicate, or a view's rule.
  select 'r', c.conrelid, 'f', d.refobjid
  from pg_constraint as c
  join pg_depend as d on d.classid = 'pg_constraint'::regclass and d.objid = c.oid
  where c.conrelid <> 0 and d.refclassid = 'pg_proc'::regclass
  union
  select 'r', a.adrelid, 'f', d.refobjid
  from pg_attrdef as a
  join pg_depend as d on d.classid = 'pg_attrdef'::regclass and d.objid = a.oid
  where d.refclassid = 'pg_proc'::regclass
  union
  select 'r', x.indrelid, 'f', d.refobjid
  from pg_index as x
  join pg_depend as d on d.classid = 'pg_class'::regclass and d.objid = x.indexrelid
  where d.refclassid = 'pg_proc'::regclass
  union
  select 'r', w.ev_class, 'f', d.refobjid
  from pg_rewrite as w
  join pg_depend as d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
  where d.refclassid = 'pg_proc'::regclass
  union
  -- A view over a view, and a partition or child of a table.
  select 'r', w.ev_class, 'r', d.refobjid
  from pg_rewrite as w
  join pg_depend as d on d.classid = 'pg_rewrite'::regclass and d.objid = w.oid
  join pg_class as c on c.oid = d.refobjid and c.relkind in ('v', 'm')
  where d.refclassid = 'pg_class'::regclass and d.refobjid <> w.ev_class
  union
  select 'r', i.inhparent, 'r', i.inhrelid
  from pg_inherits as i
),
root_relation as (
  select r.oid
  from scope_relation as r
  cross join candidate as k
  where has_any_column_privilege(k.oid, r.oid, 'SELECT, INSERT, UPDATE, REFERENCES')
    or has_table_privilege(k.oid, r.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
),
closure (kind, oid) as (
  (
    select 'f'::text, f.oid
    from scope_function as f
    cross join candidate as k
    where has_function_privilege(k.oid, f.oid, 'EXECUTE')
    union
    select 'r', r.oid
    from root_relation as r
    union
    select 'f', d.refobjid
    from root_relation as r
    join pg_policy as p on p.polrelid = r.oid
    join pg_depend as d on d.classid = 'pg_policy'::regclass and d.objid = p.oid
    where d.refclassid = 'pg_proc'::regclass
  )
  union
  select e.to_kind, e.to_oid
  from closure as c
  join edge as e on e.from_kind = c.kind and e.from_oid = c.oid
),
reached as (
  select f.qualified_name, f.proconfig, f.src
  from closure as c
  join scope_function as f on f.oid = c.oid
  where c.kind = 'f'
),
finding (branch, object, detail) as (
  select 'dynamic_sql'::text, r.qualified_name, 'reachable by trace_candidate and runs dynamic SQL (execute or dblink)'::text
  from reached as r
  where r.src ~ '\m(execute|dblink\w*)\M'
  union all
  select 'set_config', r.qualified_name, 'reachable by trace_candidate and calls set_config or names pg_settings'
  from reached as r
  where r.src ~ '\m(set_config|pg_settings)\M'
  union all
  select 'set_statement', r.qualified_name, 'reachable by trace_candidate and runs a SET or RESET statement'
  from reached as r
  where r.src ~ ('(^|' || chr(59) || '|>>|\m(begin|then|else|loop|atomic)\M)\s*(set|reset)\s')
  union all
  select 'request_guc', r.qualified_name, 'reachable by trace_candidate and names a request. parameter'
  from reached as r
  where r.src ~ '(^|[^[:alnum:]_.])request\.'
  union all
  select 'proconfig', r.qualified_name, 'reachable by trace_candidate and carries the setting ' || s.entry
  from reached as r
  cross join lateral unnest(r.proconfig) as s (entry)
  where s.entry <> 'search_path=""'
),
-- The gateway's own grants, anywhere.
gateway as (
  select r.oid, r.rolname
  from pg_roles as r
  where r.rolname in ('candidate_gateway_login', 'trace_candidate_gateway')
),
object_grant (grantee, object, privilege) as (
  select a.grantee, format('%I.%I', n.nspname, c.relname), a.privilege_type
  from pg_class as c
  join pg_namespace as n on n.oid = c.relnamespace
  cross join lateral aclexplode(c.relacl) as a
  union all
  select a.grantee, format('%I.%I.%I', n.nspname, c.relname, t.attname), a.privilege_type
  from pg_attribute as t
  join pg_class as c on c.oid = t.attrelid
  join pg_namespace as n on n.oid = c.relnamespace
  cross join lateral aclexplode(t.attacl) as a
  union all
  select a.grantee, format('%I.%I(%s)', n.nspname, p.proname, pg_get_function_identity_arguments(p.oid)), a.privilege_type
  from pg_proc as p
  join pg_namespace as n on n.oid = p.pronamespace
  cross join lateral aclexplode(p.proacl) as a
)
select f.branch, f.object, f.detail
from finding as f
where not exists (
  select 1
  from allowed as a
  where a.branch = f.branch and a.function_name = f.object
)
union all
select 'gateway_grant'::text, o.object, (g.rolname || ' holds ' || o.privilege || ' itself')::text
from object_grant as o
join gateway as g on g.oid = o.grantee
union all
select 'api_set_role'::text, 'trace_api'::text, 'can SET ROLE trace_candidate'::text
from pg_roles as a
cross join candidate as k
where a.rolname = 'trace_api' and pg_has_role(a.oid, k.oid, 'SET')
