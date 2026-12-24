-- M3b, the fix round after its review (docs/reviews/M3b.md). M3B-REV-7 (W0-24, I-M3b-1; rules 1, 2): no card is finished for a candidate who withdrew
-- integrity_results_guard refuses to store a band after a withdrawal. A card whose quality card was still missing had its band by
-- then, and was finished all the same. Now every final state is refused, under the same lock as the other guards. The job's
-- transaction goes back, its flags with it, and its next try sees the withdrawal and ends.
-- From 20261014151833 but for that check.
set local lock_timeout = '5s';
create or replace function private.integrity_cards_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
-- m3b:integrity_cards_guard
declare
  v_meets boolean;
  v_has_quality boolean;
  v_flags int;
  v_not_pending int;
  v_not_unused int;
  v_strong boolean;
  v_review boolean;
begin
  if tg_op = 'DELETE' then
    raise exception 'TRACE_GUARD: an integrity card is never deleted' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' then
    if (to_jsonb(new) - 'review_state') is distinct from (to_jsonb(old) - 'review_state') then
      raise exception 'TRACE_GUARD: only review_state of an integrity card can change' using errcode = '42501';
    end if;
    if old.review_state <> 'awaiting_quality' or new.review_state = 'awaiting_quality' then
      raise exception 'TRACE_GUARD: review_state moves once, from awaiting_quality to a final state'
        using errcode = '42501';
    end if;
  end if;

  select c.meets_cutoff into v_meets
  from public.quality_cards as c where c.org_id = new.org_id and c.session_id = new.session_id;
  v_has_quality := found;
  select count(*), count(*) filter (where f.state <> 'pending'), count(*) filter (where f.state <> 'not_used'),
      coalesce(bool_or(f.tier in ('T1', 'T2') or f.untrusted or f.raw_media), false),
      coalesce(bool_or(f.tier = 'T3' and f.severity in ('medium', 'hard')), false)
        or count(distinct f.family) filter (where f.tier = 'T3') >= 2
    into v_flags, v_not_pending, v_not_unused, v_strong, v_review
  from integrity.flags as f where f.org_id = new.org_id and f.session_id = new.session_id;

  if new.review_state = 'awaiting_quality' then
    if v_has_quality or v_flags > 0 then
      raise exception 'TRACE_GUARD: awaiting_quality needs no quality card and no flags' using errcode = '42501';
    end if;
    return new;
  end if;
  -- W0-24, I-M3b-1: a withdrawal may have come while the card waited for its quality card. The invitation is locked, so none slips
  -- in between.
  if private.withdrawn_under_lock(new.org_id, new.session_id) then
    raise exception 'TRACE_GUARD: a withdrawn candidate gets no integrity card' using errcode = '42501';
  end if;
  if new.review_state = 'reviewed' then
    if not v_has_quality or v_meets is not true or v_not_pending > 0 then
      raise exception 'TRACE_GUARD: reviewed needs a quality card at or above the cutoff and pending flags only'
        using errcode = '42501';
    end if;
  elsif new.review_state = 'not_reviewed_below_cutoff' then
    if not v_has_quality or v_meets is not false or v_not_unused > 0 then
      raise exception 'TRACE_GUARD: not_reviewed_below_cutoff needs a quality card below the cutoff and not_used flags only'
        using errcode = '42501';
    end if;
  end if;
  -- Band / flag consistency (not_used flags count too).
  if new.band = 'strong_concern' and not v_strong then
    raise exception 'TRACE_GUARD: strong_concern needs a T1/T2, untrusted or raw-media flag' using errcode = '42501';
  end if;
  if new.band = 'review' and (v_strong or not v_review) then
    raise exception 'TRACE_GUARD: review needs a T3 medium/hard flag or soft flags in two families, and no strong flag'
      using errcode = '42501';
  end if;
  if new.band in ('clear', 'insufficient_evidence') and (v_strong or v_review) then
    raise exception 'TRACE_GUARD: the band is lower than its flags' using errcode = '42501';
  end if;
  if new.band = 'clear' and new.coverage_permille < new.coverage_floor_permille then
    raise exception 'TRACE_GUARD: clear needs coverage at or above the floor' using errcode = '42501';
  end if;
  return new;
end
$$;
