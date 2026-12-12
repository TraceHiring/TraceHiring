-- MT-16.schema_usage: trace_candidate may look into a schema besides public and private.
create schema mt_16_area;
grant usage on schema mt_16_area to trace_candidate;
