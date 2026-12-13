-- A freshly inserted person is not yet visible to the STABLE helper that looks the row up,
-- so "insert ... returning" failed. Check the row's own household directly instead.
drop policy "read accessible people" on public.people;
create policy "read accessible people" on public.people for select to authenticated
  using (
    private.is_household_member(household_id, true)
    or exists (select 1 from public.person_access pa where pa.person_id = id and pa.user_id = (select auth.uid()))
  );
