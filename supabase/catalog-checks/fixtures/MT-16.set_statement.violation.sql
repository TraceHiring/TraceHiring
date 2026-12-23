-- MT-16.set_statement: a function trace_candidate may execute writes a table it holds nothing on, whose trigger calls a
-- function that rewrites the claims: the closure follows the write, the trigger and the call. (The body names a request.
-- parameter too, so request_guc reports it as well.)
create table private.mt_16_log (id integer);
create function private.mt_16_rewrite() returns void language plpgsql set search_path = '' as
'begin
  set local request.jwt.claims = ''{}'';
end';
create function private.mt_16_log_trigger() returns trigger language plpgsql set search_path = '' as
'begin perform private.mt_16_rewrite(); return null; end';
create trigger mt_16_log after insert on private.mt_16_log
for each row execute function private.mt_16_log_trigger();
create function public.mt_16_write() returns void language sql security definer set search_path = '' as
'insert into private.mt_16_log (id) values (1)';
grant execute on function public.mt_16_write() to trace_candidate;
