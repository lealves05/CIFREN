-- Desfaz a 012. ATENÇÃO: usuários com visão limitada voltam a ver clientes, fornecedores e auditoria de todas as empresas da organização.
do $$
declare p record;
begin
  for p in select tablename, policyname from pg_policies where schemaname='public' and policyname in ('company_isolation','company_see','company_add','company_edit','company_del') loop execute format('drop policy %I on %I', p.policyname, p.tablename); end loop;
end $$;
alter table counterparties drop column if exists company_ids; alter table cost_centers drop column if exists company_ids; alter table categories drop column if exists company_ids;
alter table audit_events drop column if exists company_id;
update integration_keys set revoked_at=now() where company_id is not null and revoked_at is null; -- chave de uma empresa só não pode virar chave de todas
alter table integration_keys drop column if exists company_id;
drop index if exists titles_counterparty_idx, titles_cost_center_idx;
-- falha de propósito se duas empresas já tiverem o mesmo número externo: resolva antes de voltar
drop index if exists titles_external_uq;
create unique index titles_external_uq on titles(org_id, source, external_id) where external_id is not null;
drop function if exists company_visible(uuid); drop function if exists company_scope();
delete from _migrations where name='012_visao_por_empresa.sql';
