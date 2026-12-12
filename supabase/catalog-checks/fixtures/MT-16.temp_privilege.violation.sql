-- MT-16.temp_privilege: trace_candidate may create temporary objects again.
do 'begin execute format(''grant temporary on database %I to trace_candidate'', current_database()); end';
