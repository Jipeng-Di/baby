-- Deleting an account failed with "Baby is not active in this family" when the family had another
-- member and a removed baby: handing the leaving user's records to the remaining member is an UPDATE,
-- and the validation triggers refused any write for a baby that is no longer active.
--
-- The active-baby check now steps aside while delete_account() is running (the same transaction-local
-- flag that already lets it change the recorder). Everything else is unchanged.

create or replace function public.validate_feeding() returns trigger
language plpgsql set search_path = '' as $$
declare deleting boolean := current_setting('app.deleting_account', true) is not distinct from '1';
begin
 if new.fed_at > now() + interval '5 minutes' then raise exception 'Feeding time cannot be in the future'; end if;
 if not deleting and not exists(select 1 from public.babies where id=new.baby_id and family_id=new.family_id and is_active) then
   raise exception 'Baby is not active in this family';
 end if;
 if tg_op='UPDATE' then
   if new.created_by<>old.created_by and not deleting then
     raise exception 'Cannot change creator';
   end if;
 else
   if new.created_by<>(select auth.uid()) then raise exception 'Invalid creator'; end if;
 end if;
 return new;
end;
$$;

create or replace function public.validate_growth_measurement() returns trigger
language plpgsql set search_path = '' as $$
declare deleting boolean := current_setting('app.deleting_account', true) is not distinct from '1';
begin
  if new.measured_at > current_date then raise exception 'Measurement date cannot be in the future'; end if;
  if not deleting and not exists(select 1 from public.babies where id=new.baby_id and family_id=new.family_id and is_active) then
    raise exception 'Baby is not active in this family';
  end if;
  if tg_op='UPDATE' then
    if new.recorded_by<>old.recorded_by and not deleting then
      raise exception 'Cannot change recorder';
    end if;
  elsif new.recorded_by<>(select auth.uid()) then
    raise exception 'Invalid recorder';
  end if;
  return new;
end;
$$;

create or replace function public.validate_baby_moment() returns trigger
language plpgsql set search_path = '' as $$
declare
  deleting boolean := current_setting('app.deleting_account', true) is not distinct from '1';
  born date;
begin
  if deleting and tg_op='UPDATE' then return new; end if;
  select birthday into born from public.babies
    where id=new.baby_id and family_id=new.family_id and is_active;
  if born is null then raise exception 'Baby is not active in this family'; end if;
  if new.occurred_on > current_date + 1 then raise exception 'Date cannot be in the future'; end if;
  if new.occurred_on < born then raise exception 'Date cannot be before birth'; end if;
  if tg_op='UPDATE' then
    if new.recorded_by<>old.recorded_by then
      raise exception 'Cannot change recorder';
    end if;
  elsif new.recorded_by<>(select auth.uid()) then
    raise exception 'Invalid recorder';
  end if;
  return new;
end;
$$;

create or replace function public.validate_baby_event() returns trigger
language plpgsql set search_path = '' as $$
declare deleting boolean := current_setting('app.deleting_account', true) is not distinct from '1';
begin
  if not deleting and not exists(select 1 from public.babies where id = new.baby_id and family_id = new.family_id and is_active) then
    raise exception 'Baby is not active in this family';
  end if;
  if new.started_at > now() + interval '5 minutes' or new.ended_at > now() + interval '5 minutes' then
    raise exception 'Time cannot be in the future';
  end if;
  if tg_op = 'UPDATE' then
    if new.created_by <> old.created_by and not deleting then
      raise exception 'Cannot change creator';
    end if;
  elsif new.created_by <> (select auth.uid()) then
    raise exception 'Invalid creator';
  end if;
  return new;
end;
$$;
