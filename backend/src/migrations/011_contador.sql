-- CIFREN Contador: perfil fiscal da empresa, meses (receita/folha), obrigações e guias, documentos com validade,
-- radar da lei e imposto de renda pessoal. Só cria tabelas novas; a única alteração em tabela existente é aceitar o ANIBI nas chaves.
create table if not exists tax_profiles (
  company_id uuid primary key references companies(id) on delete cascade,
  org_id uuid not null references organizations(id) on delete cascade,
  regime text not null check (regime in ('mei','simples','presumido','real','autonomo','associacao')),
  annex text check (annex in ('I','II','III','IV','V','R')),
  splits jsonb not null default '{}',          -- { categoria: anexo } para empresa com mais de uma atividade
  cnae text, cnae_desc text, cnaes jsonb not null default '[]',
  city text, uf text,
  iss_pct numeric(5,2) not null default 5 check (iss_pct between 0 and 10), iss_day int check (iss_day between 1 and 28),
  icms_pct numeric(5,2) not null default 0 check (icms_pct between 0 and 40),
  profit_pct numeric(5,2) not null default 30 check (profit_pct between 0 and 100),
  opened_on date,
  people jsonb not null default '[]',          -- [{ name, kind: socio|clt, gross }]
  accountant jsonb,                            -- { name, crc, email }
  start_month text not null check (start_month ~ '^\d{4}-\d{2}$'),
  updated_at timestamptz not null default now()
);
create table if not exists tax_months (
  company_id uuid not null references companies(id) on delete cascade,
  org_id uuid not null references organizations(id) on delete cascade,
  month text not null check (month ~ '^\d{4}-\d{2}$'),
  revenue numeric(18,2) check (revenue >= 0),  -- informado à mão (null = usa os lançamentos do CIFREN)
  payroll numeric(18,2) check (payroll >= 0),  -- folha + encargos do mês, para o fator R
  updated_at timestamptz not null default now(),
  primary key (company_id, month)
);
create table if not exists tax_items (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  company_id uuid not null references companies(id) on delete cascade,
  month text not null check (month ~ '^\d{4}-\d{2}$'),
  kind text not null, type text not null default 'guia' check (type in ('guia','declaracao')),
  title text not null check (char_length(title) between 1 and 160), hint text, late text,
  due_date date not null,
  amount numeric(18,2) check (amount >= 0),
  memo jsonb, review boolean not null default false, manual boolean not null default false,
  title_id uuid references titles(id) on delete set null,
  done_at timestamptz, protocol text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create unique index if not exists tax_items_uq on tax_items(company_id, month, kind) where not manual;
create index if not exists tax_items_due_idx on tax_items(org_id, due_date);
create table if not exists tax_papers (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  company_id uuid not null references companies(id) on delete cascade,
  kind text not null check (kind in ('cnd_federal','cnd_estadual','cnd_municipal','crf_fgts','cndt','alvara','avcb','licenca_sanitaria','licenca_ambiental','certificado_digital','procuracao','outro')),
  name text not null check (char_length(name) between 1 and 120), number text, expires_on date, notes text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists tax_papers_org_idx on tax_papers(org_id, company_id);

-- radar: publicações oficiais (dado público, igual para todos) e o que cada organização já leu
create table if not exists law_updates (
  id uuid primary key default gen_random_uuid(),
  source text not null, external_id text not null, title text not null, organ text, act text,
  published_on date not null, url text not null, excerpt text, topics text[] not null default '{}',
  created_at timestamptz not null default now(),
  unique (source, external_id)
);
create index if not exists law_updates_pub_idx on law_updates(published_on desc);
create table if not exists law_checks (source text primary key, checked_at timestamptz, ok boolean, message text, found int);
create table if not exists law_reads (
  org_id uuid not null references organizations(id) on delete cascade,
  company_id uuid not null references companies(id) on delete cascade,
  law_id uuid not null references law_updates(id) on delete cascade,
  status text not null check (status in ('ciente','nao_se_aplica','contador')),
  user_name text, at timestamptz not null default now(),
  primary key (company_id, law_id)
);

create table if not exists personal_tax_items (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references personal_spaces(id) on delete cascade,
  year int not null check (year between 2020 and 2100),
  kind text not null check (kind in ('renda','inss','irrf','saude','educacao','dependente','pensao','isento','bem','divida')),
  description text not null check (char_length(description) between 1 and 160),
  person text, amount numeric(18,2) not null default 0 check (amount >= 0),
  has_receipt boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists ptax_space_idx on personal_tax_items(space_id, year);

alter table integration_keys drop constraint if exists integration_keys_system_check;
alter table integration_keys add constraint integration_keys_system_check check (system in ('orbi','torven','rusten','apolven','anibi','cerebro'));

do $$
declare t text;
begin
  foreach t in array array['tax_profiles','tax_months','tax_items','tax_papers','law_reads'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('drop policy if exists org_isolation on %I', t);
    execute format($p$create policy org_isolation on %I using (org_id = nullif(current_setting('app.org_id', true), '')::uuid)
                    with check (org_id = nullif(current_setting('app.org_id', true), '')::uuid)$p$, t);
  end loop;
  execute 'alter table personal_tax_items enable row level security';
  execute 'alter table personal_tax_items force row level security';
  execute 'drop policy if exists personal_isolation on personal_tax_items';
  execute 'create policy personal_isolation on personal_tax_items using (personal_is_member(space_id)) with check (personal_is_member(space_id))';
end $$;
