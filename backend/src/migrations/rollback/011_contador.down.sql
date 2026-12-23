-- Desfaz a 011. ATENÇÃO: apaga o que foi preenchido no Contador (perfil fiscal, guias, documentos, IR pessoal). Os títulos do contas a pagar ficam.
drop table if exists personal_tax_items, law_reads, law_checks, law_updates, tax_papers, tax_items, tax_months, tax_profiles;
delete from integration_keys where system='anibi';
alter table integration_keys drop constraint if exists integration_keys_system_check;
alter table integration_keys add constraint integration_keys_system_check check (system in ('orbi','torven','rusten','apolven','cerebro'));
delete from _migrations where name='011_contador.sql';
