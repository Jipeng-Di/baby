-- Diapers can also be logged as "dry": changed, nothing in it. Parents watching for dehydration
-- or constipation want the change on record even when it was clean.
alter table public.baby_events
  drop constraint if exists baby_events_diaper_check,
  add constraint baby_events_diaper_check
    check (diaper is null or diaper in ('wet','dirty','both','dry'));
