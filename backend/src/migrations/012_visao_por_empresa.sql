-- Visão por empresa dentro da mesma organização, garantida pelo banco (políticas RESTRICTIVE somadas ao isolamento por organização).
-- app.company_ids vazio = sem limite (dono do grupo, rotinas). Preenchido = só aquelas empresas.
create or replace function company_scope() returns uuid[] language sql stable as $$
  select case when coalesce(current_setting('app.company_ids', true), '') = '' then null else string_to_array(current_setting('app.company_ids', true), ',')::uuid[] end;
$$;
create or replace function company_visible(cid uuid) returns boolean language sql stable as $$
  select company_scope() is null or coalesce(cid = any(company_scope()), false);
$$;

-- cadastros: a quais empresas pertencem. Nulo em cliente/fornecedor e centro de custo = só quem já usa enxerga; nulo em categoria = plano de contas comum.
-- Quem tem visão limitada cria já dentro das empresas dele (o padrão da coluna faz isso em qualquer rota).
alter table counterparties add column if not exists company_ids uuid[];
alter table cost_centers add column if not exists company_ids uuid[];
alter table categories add column if not exists company_ids uuid[];
alter table audit_events add column if not exists company_id uuid;
alter table integration_keys add column if not exists company_id uuid references companies(id);
create index if not exists titles_counterparty_idx on titles(counterparty_id) where counterparty_id is not null;
create index if not exists titles_cost_center_idx on titles(cost_center_id) where cost_center_id is not null;
create index if not exists audit_company_idx on audit_events(org_id, company_id, id desc);

-- cadastros antigos passam a pertencer às empresas que já os usam (a migração precisa enxergar todas as organizações: a RLS forçada volta logo abaixo)
do $$
declare t text;
begin
  foreach t in array array['counterparties','cost_centers','titles','recurring_commitments','purchases','members'] loop execute format('alter table %I no force row level security', t); end loop;
  update counterparties c set company_ids = u.ids from (select counterparty_id as id, array_agg(distinct company_id) as ids from (
      select counterparty_id, company_id from titles union all select counterparty_id, company_id from recurring_commitments
      union all select supplier_id, company_id from purchases union all select counterparty_id, company_id from members) x where counterparty_id is not null group by 1) u where u.id=c.id and c.company_ids is null;
  update cost_centers c set company_ids = u.ids from (select cost_center_id as id, array_agg(distinct company_id) as ids from (
      select cost_center_id, company_id from titles union all select cost_center_id, company_id from recurring_commitments union all select cost_center_id, company_id from purchases) x where cost_center_id is not null group by 1) u
    where u.id=c.id and c.company_ids is null;
  foreach t in array array['counterparties','cost_centers','titles','recurring_commitments','purchases','members'] loop execute format('alter table %I force row level security', t); end loop;
end $$;
alter table counterparties alter column company_ids set default company_scope();
alter table cost_centers alter column company_ids set default company_scope();
alter table categories alter column company_ids set default company_scope();

do $$
declare r record;
begin
  -- tabelas com a empresa na própria linha
  for r in select unnest(array['titles','bank_accounts','approvals','documents','expenses','purchases','members','recurring_commitments','tax_profiles','tax_months','tax_items','tax_papers','law_reads']) as t loop
    execute format('drop policy if exists company_isolation on %I', r.t);
    execute format('create policy company_isolation on %I as restrictive using (company_visible(company_id)) with check (company_visible(company_id))', r.t);
  end loop;
  -- tabelas filhas: seguem o registro de origem (que já passa pela regra acima)
  for r in select * from (values ('settlements','titles','title_id'),('recurring_occurrences','recurring_commitments','commitment_id'),('statement_imports','bank_accounts','account_id'),
      ('statement_lines','bank_accounts','account_id'),('document_links','documents','document_id'),('member_account','members','member_id'),('member_reminders','members','member_id'),('integration_feed','members','member_id')) v(t, parent, col) loop
    execute format('drop policy if exists company_isolation on %I', r.t);
    execute format('create policy company_isolation on %I as restrictive using (company_scope() is null or exists (select 1 from %I p where p.id = %I.%I)) with check (company_scope() is null or exists (select 1 from %I p where p.id = %I.%I))', r.t, r.parent, r.t, r.col, r.parent, r.t, r.col);
  end loop;
  execute 'drop policy if exists company_isolation on companies';
  execute 'create policy company_isolation on companies as restrictive using (company_visible(id)) with check (company_visible(id))';
  -- alçada de "todas as empresas" vale para quem tem visão limitada (só leitura)
  execute 'drop policy if exists company_isolation on approval_rules';
  execute 'create policy company_isolation on approval_rules as restrictive using (company_id is null or company_visible(company_id)) with check (company_visible(company_id))';
  -- auditoria: evento sem empresa (login, configuração do grupo) só aparece para quem vê todas
  execute 'drop policy if exists company_isolation on audit_events';
  execute 'create policy company_isolation on audit_events as restrictive using (company_visible(company_id)) with check (company_visible(company_id))';
  -- cadastros: ver = pertence a uma empresa minha ou está em uso nela; mexer = pertence SÓ às minhas
  for r in select * from (values
      ('counterparties','exists (select 1 from titles x where x.counterparty_id=counterparties.id) or exists (select 1 from recurring_commitments x where x.counterparty_id=counterparties.id) or exists (select 1 from purchases x where x.supplier_id=counterparties.id) or exists (select 1 from members x where x.counterparty_id=counterparties.id)'),
      ('cost_centers','exists (select 1 from titles x where x.cost_center_id=cost_centers.id) or exists (select 1 from recurring_commitments x where x.cost_center_id=cost_centers.id) or exists (select 1 from purchases x where x.cost_center_id=cost_centers.id)'),
      ('categories','company_ids is null or exists (select 1 from titles x where x.category_id=categories.id)')) v(t, used) loop
    execute format('drop policy if exists company_see on %I', r.t); execute format('drop policy if exists company_add on %I', r.t); execute format('drop policy if exists company_edit on %I', r.t); execute format('drop policy if exists company_del on %I', r.t);
    execute format('create policy company_see on %I as restrictive for select using (company_scope() is null or coalesce(company_ids && company_scope(), false) or %s)', r.t, r.used);
    execute format('create policy company_add on %I as restrictive for insert with check (company_scope() is null or (cardinality(company_ids) > 0 and company_ids <@ company_scope()))', r.t);
    execute format('create policy company_edit on %I as restrictive for update using (company_scope() is null or (cardinality(company_ids) > 0 and company_ids <@ company_scope())) with check (company_scope() is null or (cardinality(company_ids) > 0 and company_ids <@ company_scope()))', r.t);
    execute format('create policy company_del on %I as restrictive for delete using (company_scope() is null or (cardinality(company_ids) > 0 and company_ids <@ company_scope()))', r.t);
  end loop;
end $$;

-- dois ORBI, um por empresa, podem ter o mesmo número de venda: a repetição passa a ser contada por empresa
drop index if exists titles_external_uq;
create unique index if not exists titles_external_uq on titles(org_id, company_id, source, external_id) where external_id is not null;
