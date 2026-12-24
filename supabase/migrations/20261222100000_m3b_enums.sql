-- M3b-0 (specs/m3b-candidate-experience.md 5.1, DB-1): the two new enum labels, alone in their file. A label cannot be used
-- in the transaction that adds it, and every migration file is one transaction; the files after this one use them.
-- withdrawn: the candidate's own act (B-27). It is terminal and never an outcome (I-M3b-1, rule 2).
set local lock_timeout = '5s';
alter type public.invitation_status add value 'withdrawn';
-- voice: a section or bank item answered by speaking (B-15).
alter type public.section_format add value 'voice';
