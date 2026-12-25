-- Quest and LabCorp measure some markers with methods that give different numbers. Those become one marker per method,
-- linked by method_of. Where only the labs' ranges differ the marker stays whole and the app uses the stricter range
-- (toSeries in src/lib/series.ts). No result, unit or printed range is changed here, only which marker a result belongs to.
alter table public.biomarkers
  add column method_of text references public.biomarkers(slug) on update cascade on delete set null, -- the general marker this is a version of
  add column method text; -- how it is measured, shown under the name
create index on public.biomarkers (method_of);

insert into public.biomarkers (slug, name, short_name, category, canonical_unit, sort_order, method_of, method) values
  ('testosterone_total_ms', 'Testosterone, Total (mass spectrometry)', 'Total T (mass spec)', 'hormones', 'ng/dL', 100, 'testosterone_total', 'Mass spectrometry. Quest''s test.'),
  ('testosterone_free_direct_method', 'Testosterone, Free (direct method)', 'Free T (direct)', 'hormones', 'pg/mL', 101, 'testosterone_free', 'Direct analog immunoassay. LabCorp''s test. Reads far lower than dialysis.'),
  ('igf1_ms', 'IGF-1 (mass spectrometry)', 'IGF-1 (mass spec)', 'hormones', 'ng/mL', 107, 'igf1', 'Mass spectrometry. Quest''s test.'),
  ('insulin_quest', 'Insulin (Quest)', 'Insulin (Quest)', 'metabolic', 'uIU/mL', 22, 'insulin', 'Quest''s immunoassay. Insulin tests from different makers are not aligned with each other.'),
  ('progesterone_quest', 'Progesterone (Quest)', 'Progesterone (Quest)', 'hormones', 'ng/mL', (select sort_order from public.biomarkers where slug = 'progesterone'), 'progesterone', 'Quest''s immunoassay. Its normal range for men reaches almost three times higher than LabCorp''s.'),
  ('magnesium_serum', 'Magnesium, Serum', 'Mg (serum)', 'electrolytes', 'mg/dL', 55, 'magnesium', 'Measured in serum.')
on conflict (slug) do update set name = excluded.name, short_name = excluded.short_name, category = excluded.category,
  sort_order = excluded.sort_order, method_of = excluded.method_of, method = excluded.method;

update public.biomarkers b set name = v.name, short_name = v.short_name, method = v.method
from (values
  ('testosterone_total', 'Testosterone, Total', 'Total T', 'Immunoassay at LabCorp.'),
  ('testosterone_free', 'Testosterone, Free (dialysis)', 'Free T (dialysis)', 'Equilibrium dialysis. Quest''s test.'),
  ('igf1', 'IGF-1', 'IGF-1', 'Immunoassay at LabCorp.'),
  ('insulin', 'Insulin', 'Insulin', 'Immunoassay at LabCorp, or a lab whose method is not recorded.'),
  ('progesterone', 'Progesterone', 'Progesterone', 'Immunoassay at LabCorp.'),
  ('magnesium', 'Magnesium, RBC', 'Mg (RBC)', 'Measured in red blood cells.')
) as v(slug, name, short_name, method) where b.slug = v.slug;

-- The standard magnesium code is for serum.
update public.biomarkers set loinc_codes = array_remove(loinc_codes, '19123-9') where slug = 'magnesium';
update public.biomarkers set loinc_codes = '{19123-9}' where slug = 'magnesium_serum';

insert into public.unit_conversions (biomarker_id, from_unit, factor, "offset")
select v.id, c.from_unit, c.factor, c."offset"
from public.biomarkers v join public.biomarkers b on b.slug = v.method_of join public.unit_conversions c on c.biomarker_id = b.id
on conflict (biomarker_id, from_unit) do nothing;

-- Names that mean one method whichever lab prints them.
delete from public.biomarker_aliases a using public.biomarkers b
where b.id = a.biomarker_id and a.household_id is null and a.lab_provider is null
  and ((b.slug = 'testosterone_total' and lower(a.alias) = 'testosterone, total, ms')
    or (b.slug = 'testosterone_free' and lower(a.alias) = 'free testosterone(direct)')
    or (b.slug = 'magnesium' and lower(a.alias) in ('magnesium', 'magnesium, serum')));
-- The rest depend on the lab, so the lab is part of the match.
insert into public.biomarker_aliases (biomarker_id, alias, lab_provider)
select b.id, v.alias, v.lab
from (values
  ('testosterone_total_ms', 'Testosterone, Total, MS', null), ('testosterone_total_ms', 'Testosterone, Total, LC/MS', null),
  ('testosterone_total_ms', 'Testosterone, Total', 'Quest'), ('testosterone_total_ms', 'Testosterone', 'Quest'),
  ('testosterone_free_direct_method', 'Free Testosterone(Direct)', null),
  ('testosterone_free_direct_method', 'Free Testosterone', 'LabCorp'), ('testosterone_free_direct_method', 'Testosterone, Free', 'LabCorp'),
  ('igf1_ms', 'IGF-1, LC/MS', null), ('igf1_ms', 'IGF-1', 'Quest'), ('igf1_ms', 'Insulin-Like Growth Factor I', 'Quest'),
  ('insulin_quest', 'Insulin', 'Quest'), ('insulin_quest', 'Insulin, Fasting', 'Quest'),
  ('progesterone_quest', 'Progesterone', 'Quest'), ('progesterone_quest', 'Progesterone, Immunoassay', 'Quest'),
  ('magnesium_serum', 'Magnesium', null), ('magnesium_serum', 'Magnesium, Serum', null)
) as v(slug, alias, lab) join public.biomarkers b on b.slug = v.slug
on conflict do nothing;

-- Move results already stored. Nothing else about them changes.
update public.measurements m set biomarker_id = v.id
from (values
  ('testosterone_total', 'Quest', 'testosterone_total_ms'), ('testosterone_free', 'LabCorp', 'testosterone_free_direct_method'),
  ('igf1', 'Quest', 'igf1_ms'), ('insulin', 'Quest', 'insulin_quest'), ('progesterone', 'Quest', 'progesterone_quest')
) as r(slug, lab, to_slug)
join public.biomarkers b on b.slug = r.slug join public.biomarkers v on v.slug = r.to_slug
where m.biomarker_id = b.id and m.lab_provider = r.lab;
