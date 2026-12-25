-- Peptides are their own type next to supplements and medications. The new value has to be committed
-- before anything can use it, so the rest is in 0009.
alter type public.intervention_kind add value if not exists 'peptide' after 'medication';
