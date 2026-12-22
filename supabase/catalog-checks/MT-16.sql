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
--   unscannable: the body holds a dollar-quoted, E'' or U& literal, which the comment stripper above cannot read: a quote
--     inside one would hide what follows. Write a plain literal instead.
--   sql_from_string: the body, or an expression of a relation in the closure, names a function of PostgreSQL that runs a
--     query it gets as text (query_to_xml and its family, ts_stat, ts_rewrite).
--   policy_expression, check_expression, default_expression, view_expression, trigger_expression (its WHEN): that expression of a relation in the
--     closure calls set_config or dblink, or names pg_settings or a request. parameter, itself.
--   And, whatever the closure:
--   own_operator, own_cast, own_domain, own_aggregate, own_rule, quoted_name: an operator, a cast, a domain, an aggregate
--     or a rewrite rule (a view's own rule aside) of ours in the four schemas, or a function or relation there whose name
--     needs quotes. (An operator class needs a superuser, which no migration has.) Each can run a function without its name
--     in the body as a call this check can read, so the closure above would miss it (M3a review, REV-9). None is needed.
--     A cast is ours when its function or one of its types is.
--   gateway_grant: candidate_gateway_login or trace_candidate_gateway holds a privilege of its own on a table, view,
--     sequence, column or function of any schema. They reach data only as trace_candidate.
--   api_set_role: trace_api can SET ROLE trace_candidate, so the api's own path could act as any candidate (A-17).
--   candidate_set_role: any role but postgres, a superuser, trace_candidate_gateway and candidate_gateway_login is a
--     member of trace_candidate, directly or not, whatever the options of the memberships.
--   temp_privilege: PUBLIC or a role of ours may create temporary objects in this database. PostgreSQL looks for a type
--     name in pg_temp first even when the search path is empty, so such a role could put its own function behind a type
--     that a SECURITY DEFINER function names.
--   schema_usage: trace_candidate has USAGE on a schema other than public, private and PostgreSQL's own.
--   role_setting: a stored setting of the database, trace_candidate or a gateway role sets a request. parameter, role or
--     session_authorization, so a session starts with claims or a role nobody verified.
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
    )) as src,
    case when l.lanname in ('c', 'internal') then '' else coalesce(pg_get_function_sqlbody(p.oid), p.prosrc) end as raw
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
  -- A function in a trigger's WHEN.
  select 'r', t.tgrelid, 'f', d.refobjid
  from pg_trigger as t
  join pg_depend as d on d.classid = 'pg_trigger'::regclass and d.objid = t.oid
  where not t.tgisinternal and d.refclassid = 'pg_proc'::regclass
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
  select f.qualified_name, f.proconfig, f.src, f.raw
  from closure as c
  join scope_function as f on f.oid = c.oid
  where c.kind = 'f'
),
reached_relation as (
  select r.oid, format('%I.%I', r.nspname, r.relname) as qualified_name, r.relkind
  from closure as c
  join scope_relation as r on r.oid = c.oid
  where c.kind = 'r'
),
expression (branch, object, src) as (
  select 'policy_expression'::text, r.qualified_name || ' ' || p.polname, e.src
  from reached_relation as r
  join pg_policy as p on p.polrelid = r.oid
  cross join lateral (
    values (pg_get_expr(p.polqual, p.polrelid)), (pg_get_expr(p.polwithcheck, p.polrelid))
  ) as e (src)
  union all
  select 'check_expression', r.qualified_name || ' ' || c.conname, pg_get_constraintdef(c.oid)
  from reached_relation as r
  join pg_constraint as c on c.conrelid = r.oid and c.contype = 'c'
  union all
  select 'default_expression', r.qualified_name || '.' || t.attname, pg_get_expr(a.adbin, a.adrelid)
  from reached_relation as r
  join pg_attrdef as a on a.adrelid = r.oid
  join pg_attribute as t on t.attrelid = a.adrelid and t.attnum = a.adnum
  union all
  select 'view_expression', r.qualified_name, pg_get_viewdef(r.oid)
  from reached_relation as r
  where r.relkind in ('v', 'm')
  union all
  select 'trigger_expression', r.qualified_name || ' ' || t.tgname, pg_get_triggerdef(t.oid)
  from reached_relation as r
  join pg_trigger as t on t.tgrelid = r.oid and not t.tgisinternal
  where t.tgqual is not null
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
  select 'sql_from_string', r.qualified_name, 'reachable by trace_candidate and names a function that runs a query from text'
  from reached as r
  where r.src ~ '\m(\w+_to_xml\w*|ts_stat|ts_rewrite)\M'
  union all
  select 'proconfig', r.qualified_name, 'reachable by trace_candidate and carries the setting ' || s.entry
  from reached as r
  cross join lateral unnest(r.proconfig) as s (entry)
  where s.entry <> 'search_path=""'
  union all
  select 'unscannable', r.qualified_name, 'reachable by trace_candidate and holds a dollar-quoted, E or U& literal'
  from reached as r
  where r.raw ~ '\$([A-Za-z_][A-Za-z0-9_]*)?\$'
    or r.raw ~ '\m[eE]'''
    or r.raw ~ '\m[uU]&[''"]'
  union all
  select x.branch, x.object, 'in the reach of trace_candidate and sets a parameter or names a request. parameter'
  from expression as x
  where lower(replace(x.src, '"', '')) ~ '\m(set_config|pg_settings|dblink\w*)\M|(^|[^[:alnum:]_.])request\.'
  union all
  select 'sql_from_string', x.object, 'in the reach of trace_candidate and names a function that runs a query from text'
  from expression as x
  where lower(replace(x.src, '"', '')) ~ '\m(\w+_to_xml\w*|ts_stat|ts_rewrite)\M'
),
-- What could run a function behind the back of the closure, anywhere in the four schemas.
hidden_call (branch, object, detail) as (
  select 'own_operator'::text, format('%I.%s', n.nspname, o.oprname), 'an operator of ours runs a function without its name'::text
  from pg_operator as o
  join scope_schema as n on n.oid = o.oprnamespace
  union all
  select 'own_rule', format('%I.%I %I', n.nspname, c.relname, w.rulename), 'a rewrite rule of ours runs statements this check does not read'
  from pg_rewrite as w
  join pg_class as c on c.oid = w.ev_class
  join scope_schema as n on n.oid = c.relnamespace
  where w.rulename <> '_RETURN'
  union all
  select 'own_cast', format('%s as %s', format_type(c.castsource, null), format_type(c.casttarget, null)),
    'a cast of ours may run a function without its name'
  from pg_cast as c
  where exists (select 1 from scope_function as f where f.oid = c.castfunc)
    or exists (
      select 1
      from pg_type as y
      join scope_schema as n on n.oid = y.typnamespace
      where y.oid in (c.castsource, c.casttarget)
    )
  union all
  select 'own_domain', format('%I.%I', n.nspname, y.typname), 'a domain of ours may run a function without its name'
  from pg_type as y
  join scope_schema as n on n.oid = y.typnamespace
  where y.typtype = 'd'
  union all
  select 'own_aggregate', format('%I.%I', n.nspname, p.proname), 'an aggregate of ours runs functions without their names'
  from pg_proc as p
  join scope_schema as n on n.oid = p.pronamespace
  where p.prokind = 'a'
  union all
  select 'quoted_name', format('%I.%I', n.nspname, x.name), 'this check cannot find a name that needs quotes'
  from (
    select p.pronamespace as schema_oid, p.proname::text as name
    from pg_proc as p
    union
    select c.relnamespace, c.relname::text
    from pg_class as c
    where c.relkind in ('r', 'p', 'v', 'm', 'f')
  ) as x
  join scope_schema as n on n.oid = x.schema_oid
  where x.name !~ '^[a-z_][a-z0-9_$]*$'
),
-- The roles that reach the database on Trace's behalf.
our_role as (
  select r.oid, r.rolname
  from pg_roles as r
  where (
      r.rolname like 'trace\_%'
      or r.rolname like '%\_login'
      or r.rolname in ('anon', 'authenticated', 'service_role', 'authenticator')
    )
    and not r.rolsuper
),
this_database as (
  select d.oid, d.datdba, coalesce(d.datacl, acldefault('d', d.datdba)) as acl
  from pg_database as d
  where d.datname = current_database()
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
select h.branch, h.object, h.detail
from hidden_call as h
union all
select 'gateway_grant'::text, o.object, (g.rolname || ' holds ' || o.privilege || ' itself')::text
from object_grant as o
join gateway as g on g.oid = o.grantee
union all
select 'api_set_role'::text, 'trace_api'::text, 'can SET ROLE trace_candidate'::text
from pg_roles as a
cross join candidate as k
where a.rolname = 'trace_api' and pg_has_role(a.oid, k.oid, 'SET')
union all
select 'candidate_set_role'::text, r.rolname::text, 'is a member of trace_candidate, directly or through another role'::text
from pg_roles as r
cross join candidate as k
where not r.rolsuper
  and r.rolname not in ('postgres', 'trace_candidate', 'trace_candidate_gateway', 'candidate_gateway_login')
  and pg_has_role(r.oid, k.oid, 'MEMBER')
union all
select 'temp_privilege'::text, r.rolname::text, 'may create temporary objects in this database'::text
from our_role as r
cross join this_database as d
where r.oid <> d.datdba and has_database_privilege(r.oid, d.oid, 'TEMPORARY')
union all
select 'temp_privilege'::text, 'PUBLIC'::text, 'may create temporary objects in this database'::text
from this_database as d
cross join lateral aclexplode(d.acl) as a
where a.grantee = 0 and a.privilege_type = 'TEMPORARY'
union all
select 'schema_usage'::text, n.nspname::text, 'trace_candidate has USAGE on it'::text
from pg_namespace as n
cross join candidate as k
where n.nspname not in ('public', 'private', 'information_schema')
  and n.nspname not like 'pg\_%'
  and has_schema_privilege(k.oid, n.oid, 'USAGE')
union all
select 'role_setting'::text, coalesce(r.rolname::text, 'the database'), ('is stored with ' || split_part(c.entry, '=', 1))::text
from pg_db_role_setting as s
left join pg_roles as r on r.oid = s.setrole
cross join this_database as d
cross join lateral unnest(s.setconfig) as c (entry)
where s.setdatabase in (0, d.oid)
  and (s.setrole = 0 or r.rolname in ('trace_candidate', 'trace_candidate_gateway', 'candidate_gateway_login'))
  and lower(c.entry) ~ '^(request\..*|role|session_authorization)='
