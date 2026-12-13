-- A freshly inserted person is not yet visible to the STABLE helper that looks the row up,
-- so "insert ... returning" failed. Check the row's own household directly instead.
-- The grant lookup goes through a security definer helper: querying person_access inline
-- would recurse, because that table's policy reads people.
create or replace function private.has_person_grant(p uuid, need_write boolean default false)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.person_access pa
    where pa.person_id = p and pa.user_id = (select auth.uid())
      and (not need_write or pa.role = 'editor')
  );
$$;
revoke all on function private.has_person_grant(uuid, boolean) from public;
grant execute on function private.has_person_grant(uuid, boolean) to authenticated;

alter policy "read accessible people" on public.people
  using (private.is_household_member(household_id, true) or private.has_person_grant(id));
