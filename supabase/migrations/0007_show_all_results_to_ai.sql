-- Nothing starts out hidden from AI tools: undo the APOE mark that 0006 added.
delete from public.sensitive_items s using public.genetic_variants v
where s.kind = 'genetic_variant' and s.item_id = v.id and upper(v.gene) = 'APOE';
