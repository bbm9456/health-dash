-- Global biomarker catalog, lab-name aliases (Labcorp / Quest / common), and unit conversions.
-- Canonical units follow US conventions. value_canonical = value * factor + offset.

with src(slug, name, short_name, category, unit, loinc, sort_order, aliases) as (values
  -- lipids
  ('total_cholesterol','Total Cholesterol','TC','lipids','mg/dL','{2093-3}'::text[],10,'{"Cholesterol, Total","Cholesterol Total","Total Cholesterol","Cholesterol"}'::text[]),
  ('ldl_c','LDL Cholesterol','LDL-C','lipids','mg/dL','{13457-7,18262-6,2089-1}',11,'{"LDL Chol Calc (NIH)","LDL Cholesterol Calc","LDL-Cholesterol","LDL Cholesterol","LDL-C","LDL, Calculated","LDL Chol Calc","LDL Cholesterol, Direct","LDL Direct"}'),
  ('hdl_c','HDL Cholesterol','HDL-C','lipids','mg/dL','{2085-9}',12,'{"HDL Cholesterol","HDL-Cholesterol","HDL","HDL-C"}'),
  ('triglycerides','Triglycerides','TG','lipids','mg/dL','{2571-8}',13,'{"Triglycerides","Triglyceride","TRIG"}'),
  ('non_hdl_c','Non-HDL Cholesterol','Non-HDL','lipids','mg/dL','{43396-1}',14,'{"Non-HDL Cholesterol","Non HDL Chol. (LDL+VLDL)","Non-HDL Cholesterol (calc)","Non HDL Cholesterol"}'),
  ('vldl_c','VLDL Cholesterol','VLDL','lipids','mg/dL','{13458-5}',15,'{"VLDL Cholesterol Cal","VLDL Cholesterol","VLDL-C"}'),
  ('apob','Apolipoprotein B','ApoB','lipids','mg/dL','{1884-6}',16,'{"Apolipoprotein B","Apolipoprotein B-100","APOLIPOPROTEIN B","Apo B","ApoB"}'),
  ('lpa','Lipoprotein(a)','Lp(a)','lipids','nmol/L','{43583-4,10835-7}',17,'{"Lipoprotein (a)","Lipoprotein(a)","Lp(a)","LIPOPROTEIN (a)"}'),
  ('ldl_p','LDL Particle Number','LDL-P','lipids','nmol/L','{54434-6}',18,'{"LDL-P","LDL Particle Number","LDL Particle Number (LDL-P)"}'),
  ('tc_hdl_ratio','Cholesterol/HDL Ratio','TC/HDL','lipids','ratio','{9830-1}',19,'{"T. Chol/HDL Ratio","Chol/HDLC Ratio","Cholesterol/HDL Ratio","Total Cholesterol/HDL Ratio"}'),
  -- metabolic
  ('glucose','Glucose','Glucose','metabolic','mg/dL','{2345-7,1558-6}',20,'{"Glucose","Glucose, Serum","Glucose, Plasma","Fasting Glucose","Glucose Fasting"}'),
  ('hba1c','Hemoglobin A1c','A1c','metabolic','%','{4548-4,17856-6}',21,'{"Hemoglobin A1c","Hemoglobin A1C","HbA1c","A1c","HEMOGLOBIN A1c"}'),
  ('insulin','Insulin','Insulin','metabolic','uIU/mL','{20448-7}',22,'{"Insulin","Insulin, Fasting","INSULIN"}'),
  ('uric_acid','Uric Acid','Uric Acid','metabolic','mg/dL','{3084-1}',23,'{"Uric Acid","Uric Acid, Serum","URIC ACID"}'),
  -- kidney
  ('creatinine','Creatinine','Creat','kidney','mg/dL','{2160-0}',30,'{"Creatinine","Creatinine, Serum","CREATININE"}'),
  ('egfr','eGFR','eGFR','kidney','mL/min/1.73m2','{33914-3,62238-1,98979-8}',31,'{"eGFR","eGFR If NonAfricn Am","eGFR NON-AFR. AMERICAN","eGFR (CKD-EPI)","EGFR"}'),
  ('bun','Blood Urea Nitrogen','BUN','kidney','mg/dL','{3094-0}',32,'{"BUN","Urea Nitrogen (BUN)","Urea Nitrogen","Blood Urea Nitrogen"}'),
  ('cystatin_c','Cystatin C','Cystatin C','kidney','mg/L','{33863-2}',33,'{"Cystatin C","CYSTATIN C"}'),
  -- liver
  ('alt','ALT','ALT','liver','U/L','{1742-6}',40,'{"ALT (SGPT)","ALT","SGPT","Alanine Aminotransferase"}'),
  ('ast','AST','AST','liver','U/L','{1920-8}',41,'{"AST (SGOT)","AST","SGOT","Aspartate Aminotransferase"}'),
  ('alp','Alkaline Phosphatase','ALP','liver','U/L','{6768-6}',42,'{"Alkaline Phosphatase","ALKALINE PHOSPHATASE","Alk Phos"}'),
  ('ggt','GGT','GGT','liver','U/L','{2324-2}',43,'{"GGT","Gamma-Glutamyl Transferase","Gamma Glutamyl Transferase"}'),
  ('bilirubin_total','Bilirubin, Total','T. Bili','liver','mg/dL','{1975-2}',44,'{"Bilirubin, Total","Total Bilirubin","BILIRUBIN, TOTAL"}'),
  ('albumin','Albumin','Albumin','liver','g/dL','{1751-7}',45,'{"Albumin","Albumin, Serum","ALBUMIN"}'),
  ('total_protein','Total Protein','Protein','liver','g/dL','{2885-2}',46,'{"Protein, Total","Total Protein","PROTEIN, TOTAL"}'),
  -- electrolytes / minerals
  ('sodium','Sodium','Na','electrolytes','mmol/L','{2951-2}',50,'{"Sodium","SODIUM"}'),
  ('potassium','Potassium','K','electrolytes','mmol/L','{2823-3}',51,'{"Potassium","POTASSIUM"}'),
  ('chloride','Chloride','Cl','electrolytes','mmol/L','{2075-0}',52,'{"Chloride","CHLORIDE"}'),
  ('co2','Carbon Dioxide','CO2','electrolytes','mmol/L','{2028-9}',53,'{"Carbon Dioxide, Total","Carbon Dioxide","CO2","Bicarbonate"}'),
  ('calcium','Calcium','Ca','electrolytes','mg/dL','{17861-6}',54,'{"Calcium","CALCIUM"}'),
  ('magnesium','Magnesium','Mg','electrolytes','mg/dL','{19123-9}',55,'{"Magnesium","Magnesium, Serum","Magnesium, RBC"}'),
  -- CBC
  ('wbc','White Blood Cells','WBC','cbc','x10^3/uL','{6690-2}',60,'{"WBC","White Blood Cell Count","WHITE BLOOD CELL COUNT"}'),
  ('rbc','Red Blood Cells','RBC','cbc','x10^6/uL','{789-8}',61,'{"RBC","Red Blood Cell Count","RED BLOOD CELL COUNT"}'),
  ('hemoglobin','Hemoglobin','Hgb','cbc','g/dL','{718-7}',62,'{"Hemoglobin","HEMOGLOBIN","Hgb"}'),
  ('hematocrit','Hematocrit','Hct','cbc','%','{4544-3}',63,'{"Hematocrit","HEMATOCRIT","Hct"}'),
  ('mcv','MCV','MCV','cbc','fL','{787-2}',64,'{"MCV"}'),
  ('rdw','RDW','RDW','cbc','%','{788-0}',65,'{"RDW","RDW-CV"}'),
  ('platelets','Platelets','PLT','cbc','x10^3/uL','{777-3}',66,'{"Platelets","PLATELET COUNT","Platelet Count"}'),
  ('neutrophils_abs','Neutrophils (Absolute)','ANC','cbc','x10^3/uL','{751-8}',67,'{"Neutrophils (Absolute)","ABSOLUTE NEUTROPHILS","Absolute Neutrophils"}'),
  ('lymphocytes_abs','Lymphocytes (Absolute)','ALC','cbc','x10^3/uL','{731-0}',68,'{"Lymphs (Absolute)","ABSOLUTE LYMPHOCYTES","Absolute Lymphocytes"}'),
  -- iron
  ('ferritin','Ferritin','Ferritin','iron','ng/mL','{2276-4}',70,'{"Ferritin","FERRITIN","Ferritin, Serum"}'),
  ('iron','Iron','Iron','iron','ug/dL','{2498-4}',71,'{"Iron","IRON, TOTAL","Iron, Serum"}'),
  ('tibc','TIBC','TIBC','iron','ug/dL','{2500-7}',72,'{"TIBC","Iron Bind.Cap.(TIBC)","IRON BINDING CAPACITY"}'),
  ('transferrin_sat','Transferrin Saturation','TSAT','iron','%','{2502-3}',73,'{"Iron Saturation","% SATURATION","Transferrin Saturation"}'),
  -- inflammation
  ('hs_crp','hs-CRP','hs-CRP','inflammation','mg/L','{30522-7}',80,'{"C-Reactive Protein, Cardiac","HS CRP","hs-CRP","CRP, High Sensitivity","C-Reactive Protein, High Sensitivity"}'),
  ('homocysteine','Homocysteine','Hcy','inflammation','umol/L','{13965-9}',81,'{"Homocyst(e)ine","Homocysteine","HOMOCYSTEINE"}'),
  ('esr','Sed Rate (ESR)','ESR','inflammation','mm/hr','{4537-7,30341-2}',82,'{"Sedimentation Rate-Westergren","SED RATE BY MODIFIED WESTERGREN","ESR"}'),
  -- thyroid
  ('tsh','TSH','TSH','thyroid','uIU/mL','{3016-3}',90,'{"TSH","TSH W/REFLEX TO FT4","Thyroid Stimulating Hormone"}'),
  ('free_t4','Free T4','FT4','thyroid','ng/dL','{3024-7}',91,'{"T4,Free(Direct)","Free T4","T4, FREE","Free Thyroxine"}'),
  ('free_t3','Free T3','FT3','thyroid','pg/mL','{3051-0}',92,'{"Triiodothyronine,Free,Serum","T3, FREE","Free T3"}'),
  ('tpo_ab','Thyroid Peroxidase Ab','TPO Ab','thyroid','IU/mL','{8099-4}',93,'{"Thyroid Peroxidase (TPO) Ab","THYROID PEROXIDASE ANTIBODIES","TPO Antibodies"}'),
  -- hormones
  ('testosterone_total','Testosterone, Total','Total T','hormones','ng/dL','{2986-8}',100,'{"Testosterone","Testosterone, Total","TESTOSTERONE, TOTAL, MS","Testosterone, Serum"}'),
  ('testosterone_free','Testosterone, Free','Free T','hormones','pg/mL','{2991-8}',101,'{"Free Testosterone(Direct)","TESTOSTERONE, FREE","Free Testosterone"}'),
  ('shbg','SHBG','SHBG','hormones','nmol/L','{13967-5}',102,'{"Sex Horm Binding Glob, Serum","SEX HORMONE BINDING GLOBULIN","SHBG"}'),
  ('estradiol','Estradiol','E2','hormones','pg/mL','{2243-4}',103,'{"Estradiol","ESTRADIOL","Estradiol, Sensitive"}'),
  ('dhea_s','DHEA-Sulfate','DHEA-S','hormones','ug/dL','{2191-5}',104,'{"DHEA-Sulfate","DHEA SULFATE","DHEA-S"}'),
  ('psa','PSA, Total','PSA','hormones','ng/mL','{2857-1}',105,'{"Prostate Specific Ag","PSA, TOTAL","PSA"}'),
  ('cortisol','Cortisol','Cortisol','hormones','ug/dL','{2143-6}',106,'{"Cortisol","CORTISOL, TOTAL","Cortisol - AM"}'),
  ('igf1','IGF-1','IGF-1','hormones','ng/mL','{2484-4}',107,'{"Insulin-Like Growth Factor I","IGF 1","IGF-1"}'),
  -- vitamins
  ('vitamin_d','Vitamin D, 25-Hydroxy','Vit D','vitamins','ng/mL','{62292-8,1989-3}',110,'{"Vitamin D, 25-Hydroxy","VITAMIN D,25-OH,TOTAL,IA","25-Hydroxyvitamin D","Vitamin D 25 Hydroxy"}'),
  ('vitamin_b12','Vitamin B12','B12','vitamins','pg/mL','{2132-9}',111,'{"Vitamin B12","VITAMIN B12","Cobalamin"}'),
  ('folate','Folate','Folate','vitamins','ng/mL','{2284-8}',112,'{"Folate (Folic Acid), Serum","FOLATE, SERUM","Folate"}'),
  ('omega3_index','Omega-3 Index','O3 Index','vitamins','%','{}',113,'{"Omega-3 Index","OmegaCheck","Omega-3 Total"}'),
  -- body composition (DEXA)
  ('dexa_body_fat_pct','Body Fat %','Body Fat','body_composition','%','{}',200,'{"Total Body Fat %","Body Fat %","Total Body % Fat","% Fat"}'),
  ('dexa_lean_mass','Lean Mass','Lean','body_composition','lb','{}',201,'{"Lean Mass","Total Lean Mass","Lean Tissue"}'),
  ('dexa_fat_mass','Fat Mass','Fat Mass','body_composition','lb','{}',202,'{"Fat Mass","Total Fat Mass","Fat Tissue"}'),
  ('dexa_vat','Visceral Fat (VAT)','VAT','body_composition','lb','{}',203,'{"VAT Mass","Visceral Fat","Visceral Adipose Tissue","VAT"}'),
  ('dexa_almi','Appendicular Lean Mass Index','ALMI','body_composition','kg/m2','{}',204,'{"ALMI","Appendicular Lean Mass Index","RSMI"}'),
  ('dexa_bmd_total','Bone Mineral Density (Total)','BMD','body_composition','g/cm2','{}',205,'{"Total BMD","BMD Total","Bone Mineral Density"}'),
  ('dexa_t_score','BMD T-score','T-score','body_composition','SD','{}',206,'{"T-score","T Score","Total T-score"}'),
  ('dexa_z_score','BMD Z-score','Z-score','body_composition','SD','{}',207,'{"Z-score","Z Score","Total Z-score"}'),
  ('dexa_ag_ratio','Android/Gynoid Ratio','A/G','body_composition','ratio','{}',208,'{"A/G Ratio","Android/Gynoid Ratio"}'),
  -- vitals
  ('weight','Body Weight','Weight','vitals','lb','{29463-7}',300,'{"Weight","Body Weight","Total Mass"}'),
  ('bp_systolic','Blood Pressure (Systolic)','SBP','vitals','mmHg','{8480-6}',301,'{"Systolic","Systolic BP","BP Systolic"}'),
  ('bp_diastolic','Blood Pressure (Diastolic)','DBP','vitals','mmHg','{8462-4}',302,'{"Diastolic","Diastolic BP","BP Diastolic"}'),
  ('resting_hr','Resting Heart Rate','RHR','vitals','bpm','{40443-4}',303,'{"Resting Heart Rate","Pulse","Heart Rate"}'),
  ('vo2max','VO2 Max','VO2max','vitals','mL/kg/min','{}',304,'{"VO2 Max","VO2max","VO2 max"}')
),
ins as (
  insert into public.biomarkers (slug, name, short_name, category, canonical_unit, loinc_codes, sort_order)
  select slug, name, short_name, category, unit, loinc, sort_order from src
  returning id, slug
),
al as (
  select ins.id, a, row_number() over (partition by lower(a) order by src.sort_order) rn
  from ins join src using (slug), unnest(src.aliases) a
)
insert into public.biomarker_aliases (biomarker_id, alias)
select id, a from al where rn = 1;

-- unit conversions into canonical units
insert into public.unit_conversions (biomarker_id, from_unit, factor, "offset")
select b.id, c.from_unit, c.factor, c.off
from (values
  ('total_cholesterol','mmol/L',38.67,0),
  ('ldl_c','mmol/L',38.67,0),
  ('hdl_c','mmol/L',38.67,0),
  ('non_hdl_c','mmol/L',38.67,0),
  ('vldl_c','mmol/L',38.67,0),
  ('triglycerides','mmol/L',88.57,0),
  ('apob','g/L',100,0),
  ('glucose','mmol/L',18.016,0),
  ('hba1c','mmol/mol',0.09148,2.152),
  ('insulin','pmol/L',0.144,0),
  ('uric_acid','umol/L',0.0168,0),
  ('creatinine','umol/L',0.0113,0),
  ('bun','mmol/L',2.8,0),
  ('calcium','mmol/L',4.008,0),
  ('magnesium','mmol/L',2.431,0),
  ('ferritin','ug/L',1,0),
  ('iron','umol/L',5.585,0),
  ('hs_crp','mg/dL',10,0),
  ('free_t4','pmol/L',0.0777,0),
  ('free_t3','pmol/L',0.651,0),
  ('testosterone_total','nmol/L',28.84,0),
  ('testosterone_free','pmol/L',0.2884,0),
  ('testosterone_free','ng/dL',10,0),
  ('estradiol','pmol/L',0.2724,0),
  ('dhea_s','umol/L',36.81,0),
  ('cortisol','nmol/L',0.03625,0),
  ('vitamin_d','nmol/L',0.4006,0),
  ('vitamin_b12','pmol/L',1.355,0),
  ('folate','nmol/L',0.441,0),
  ('hemoglobin','g/L',0.1,0),
  ('dexa_lean_mass','kg',2.20462,0),
  ('dexa_fat_mass','kg',2.20462,0),
  ('dexa_vat','kg',2.20462,0),
  ('dexa_vat','g',0.00220462,0),
  ('weight','kg',2.20462,0)
) as c(slug, from_unit, factor, off)
join public.biomarkers b on b.slug = c.slug;
