// Contador: contas do motor fiscal (valores conferidos à mão) e as rotas, com integração LORLER, alçada, radar e isolamento.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { boot, client, signup, PASS } from './helpers.js';
import * as T from '../src/lib/tax.js';

let ctx; let a; let b; let co; let coB;
const day = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const cur = () => day().slice(0, 7);
before(async () => { ctx = await boot(); a = await signup(ctx.base, 1); b = await signup(ctx.base, 2);
  co = (await a.get('/api/companies')).data.items[0].id; coB = (await b.get('/api/companies')).data.items[0].id; });
after(() => ctx.close());

test('Simples: alíquota efetiva, fator R e virada de faixa', () => {
  assert.equal(T.simplesDas({ month: '2026-12', splits: { III: 38400 }, rbt12: 412000 }).amount, 3539.88); // (412000×13,5%−17640)/412000 × 38400
  assert.equal(T.simplesDas({ month: '2026-12', splits: { I: 10000 }, rbt12: 100000 }).amount, 400);
  assert.equal(T.simplesDas({ month: '2026-12', splits: { R: 10000 }, rbt12: 100000, payroll12: 27999, sum12: 100000 }).lines[0].annex, 'V');
  assert.equal(T.simplesDas({ month: '2026-12', splits: { R: 10000 }, rbt12: 100000, payroll12: 28000, sum12: 100000 }).lines[0].annex, 'III');
  for (const [k, lim] of [['I', 180000], ['III', 720000], ['V', 1800000]]) { const x = T.simplesRate(k, lim).effective; const y = T.simplesRate(k, lim + 0.01).effective; assert.ok(Math.abs(x - y) < 1e-6, `${k} ${lim}`); } // sem degrau entre faixas
  assert.equal(T.simplesDas({ month: '2027-01', splits: { III: 1000 }, rbt12: 1000 }).review, true); // tabela de 2027 pede conferência
});
test('Simples: empresa nova usa a média multiplicada por 12', () => {
  assert.deepEqual(T.rbt12Of({ '2026-05': 10000, '2026-06': 20000 }, '2026-07', '2026-05-10'), { rbt12: 180000, sum12: 30000, months: 2 });
  assert.equal(T.rbt12Of({ '2026-05': 10000 }, '2026-05', '2026-05-10').rbt12, 120000);
});
test('Folha 2026: INSS, teto, IR e redução da Lei 15.270', () => {
  assert.equal(T.inssEmployee(3440, 2026), 301.39); assert.equal(T.inssEmployee(20000, 2026), T.inssEmployee(8475.55, 2026)); assert.equal(T.inssOwner(20000, 2026), 932.31);
  assert.equal(T.irrf(5000, 550, 2026), 0); assert.equal(T.irrf(6000, 660, 2026), 380.02); assert.ok(T.irrf(7350, 808.5, 2026) > 0);
  assert.equal(T.payroll([{ kind: 'clt', gross: 3440 }], 2027).review, true);
});
test('IR anual: completa × simplificada', () => {
  const r = T.irpf({ taxable: 93600, inss: 7920, health: 8640, education: [5000], dependents: 1, withheld: 4560.24 });
  assert.equal(r.completo.tax, 8676.18); assert.equal(r.simplificado.tax, 9984.24); assert.equal(r.best, 'completo'); assert.equal(r.education_used, 3561.5);
  assert.equal(T.irpf({ taxable: 60000 }).simplificado.tax, 0);
});
test('Datas: feriados, fim de semana e regras de cada guia', () => {
  assert.equal(T.dueOn('2026-12', 20, 'depois'), '2026-12-21'); assert.equal(T.dueOn('2026-12', 20, 'antes'), '2026-12-18');
  assert.ok(T.holidays(2026).has('2026-04-03') && T.holidays(2026).has('2026-06-04')); assert.equal(T.lastBusiness('2027-01'), '2027-01-29');
  const c = { regime: 'presumido', das: {}, revenue: 100000, quarter: 300000, services: true, goods: false, servicesRevenue: 100000, issPct: 5, issDay: 10, pay: T.payroll([], 2026) };
  const o = Object.fromEntries(T.obligationsFor('2026-12', c).map((i) => [i.kind, i]));
  assert.equal(o.pis_cofins.amount, 3650); assert.equal(o.irpj.amount, 96000 * 0.15 + 3600); assert.equal(o.csll.amount, 8640); assert.equal(o.iss.amount, 5000);
  assert.equal(T.obligationsFor('2027-03', c).find((i) => i.kind === 'pis_cofins').title, 'CBS');
  assert.equal(T.lateFine(1000, 1), 3.3); assert.equal(T.lateFine(1000, 400), 200);
});

test('sem perfil: pede o cadastro; com perfil: calcula com a receita dos sistemas LORLER (ANIBI incluído)', async () => {
  assert.equal((await a.get('/api/contador')).data.profile, null);
  assert.equal((await a.get('/api/contador/items')).data.code, 'PROFILE_REQUIRED');
  const m1 = T.addMonths(cur(), -1);
  for (const system of ['orbi', 'anibi']) {
    const k = await a.post('/api/integrations/connect', { system }); assert.equal(k.status, 201);
    const r = await client(ctx.base).post('/api/integrations/lorler/v1/movements', { items: [{ external_id: `v-${system}`, kind: 'receber', description: 'Vendas', amount: 5000, due_date: `${m1}-10`, competence_date: `${m1}-10` }] }, { authorization: `Bearer ${k.data.key}` });
    assert.equal(r.data.created, 1);
  }
  assert.equal((await a.put('/api/contador/profile', { regime: 'simples' })).status, 400); // sem anexo
  const p = await a.put('/api/contador/profile', { regime: 'simples', annex: 'III', opened_on: '2020-01-01', people: [{ name: 'Sócio', kind: 'socio', gross: 6000 }] });
  assert.equal(p.status, 200, JSON.stringify(p.data));
  const o = (await a.get('/api/contador')).data;
  assert.equal(o.revenue.previous, 10000); assert.deepEqual(o.revenue.by_source.map((s) => s.label).sort(), ['ANIBI', 'ORBI']); assert.equal(o.team.length, 6);
  const das = (await a.get(`/api/contador/items?from=2020-01-01&to=2100-01-01`)).data.items.find((i) => i.kind === 'das' && i.month === m1);
  assert.equal(das.amount, 600); // 6% de 10.000
  const x = (await a.get('/api/contador/items?from=2020-01-01&to=2100-01-01')).data.items.find((i) => i.kind === 'inss_ir' && i.month === m1); assert.equal(x.amount, 1040.02); // 660 + 380,02
});
test('mês informado à mão vale mais que os lançamentos', async () => {
  const m1 = T.addMonths(cur(), -1); assert.equal((await a.put(`/api/contador/months/${m1}`, { revenue: 20000, payroll: 3000 })).status, 200);
  const get = async () => (await a.get('/api/contador/items?from=2020-01-01&to=2100-01-01')).data.items.find((i) => i.kind === 'das' && i.month === m1).amount;
  assert.equal(await get(), 1200); await a.put(`/api/contador/months/${m1}`, { revenue: null, payroll: null }); assert.equal(await get(), 600);
  assert.equal((await a.put(`/api/contador/months/${T.addMonths(cur(), 1)}`, { revenue: 1 })).status, 400);
});
test('aprovar guia cria a conta a pagar uma vez só; paga lá, fica paga aqui; valor aprovado não muda sozinho', async () => {
  const m1 = T.addMonths(cur(), -1); const list = async () => (await a.get('/api/contador/items?from=2020-01-01&to=2100-01-01')).data.items; const das = async () => (await list()).find((i) => i.kind === 'das' && i.month === m1);
  const i = await das(); const [r1, r2] = await Promise.all([a.post(`/api/contador/items/${i.id}/approve`, { amount: 612.34 }), a.post(`/api/contador/items/${i.id}/approve`, { amount: 612.34 })]);
  assert.deepEqual([r1.status, r2.status].sort(), [200, 409]); const tid = (r1.data.title_id || r2.data.title_id);
  const t = (await a.get(`/api/titles/${tid}`)).data; assert.equal(Number(t.amount), 612.34); assert.equal(t.kind, 'pagar'); assert.equal(t.category.name, 'Simples Nacional (DAS)');
  await a.put(`/api/contador/months/${m1}`, { revenue: 99999 }); assert.equal((await das()).amount, 612.34); await a.put(`/api/contador/months/${m1}`, { revenue: null });
  assert.equal((await a.post(`/api/contador/items/${i.id}/done`)).status, 409); assert.equal((await das()).status, 'aprovada');
  let acc = (await a.get('/api/accounts')).data.items?.[0]; if (!acc) acc = (await a.post('/api/accounts', { company_id: co, name: 'Banco', type: 'banco', opening_balance: 1000, opening_date: '2026-01-01' })).data;
  const s = await a.post(`/api/titles/${tid}/settle`, { account_id: acc.id, paid_at: day(), amount: 612.34 }); assert.ok([200, 201].includes(s.status), JSON.stringify(s.data)); assert.equal((await das()).status, 'paga');
  const d = (await list()).find((x) => x.kind === 'pgdas' && x.month === m1); assert.equal((await a.post(`/api/contador/items/${d.id}/approve`, { amount: 1 })).status, 409);
  assert.equal((await a.post(`/api/contador/items/${d.id}/done`, { protocol: 'REC-1' })).status, 200); assert.equal((await list()).find((x) => x.id === d.id).status, 'entregue');
});
test('conta cancelada devolve a guia para conferência', async () => {
  const r = await a.post('/api/contador/items', { title: 'IPTU do salão', due_date: day(), amount: 300 }); assert.equal(r.status, 201);
  const ap = await a.post(`/api/contador/items/${r.data.id}/approve`, { amount: 300 }); const c = await a.post(`/api/titles/${ap.data.title_id}/cancel`, { reason: 'lançado errado' }); assert.equal(c.status, 200, JSON.stringify(c.data));
  const i = (await a.get('/api/contador/items')).data.items.find((x) => x.id === r.data.id); assert.equal(i.status, 'aberta'); assert.equal((await a.post(`/api/contador/items/${i.id}/approve`, { amount: 300 })).status, 200);
  assert.equal((await a.del(`/api/contador/items/${i.id}`)).status, 409); // aprovada não some
});
test('regimes, folha e demonstrativos fecham', async () => {
  const r = (await a.get('/api/contador/regimes?revenue=412000&owners=72000&salaries=0&profit=30')).data; assert.equal(r.comparison.rows.find((x) => x.key === 'simples').total, 37980); assert.equal(r.comparison.best, 'simples');
  assert.equal((await a.get('/api/contador/payroll')).data.net, 4959.98);
  const s = (await a.get('/api/contador/statements')).data; const lado = Math.round((s.balance.liabilities_total + s.balance.equity) * 100) / 100; assert.equal(s.balance.assets_total, lado); assert.equal(s.results.length, 12);
  for (const g of s.balance.assets) assert.equal(Math.round(g.items.reduce((x, i) => x + i.value, 0) * 100), Math.round(g.value * 100));
});
test('documentos com validade e avisos sem repetir', async () => {
  const soon = T.addDays(day(), 5); assert.equal((await a.post('/api/contador/papers', { kind: 'alvara', name: 'Alvará', expires_on: soon })).status, 201);
  const { orgTx } = await import('../src/db.js'); const { taxAlerts } = await import('../src/lib/accountant.js'); const org = (await a.get('/api/auth/me')).data.org.id;
  const n = async () => (await a.get('/api/notifications')).data.items.filter((x) => /Alvará/.test(x.title)).length;
  await orgTx(org, taxAlerts); await orgTx(org, taxAlerts); assert.equal(await n(), 1);
});
test('Cérebro recebe os impostos junto dos indicadores de antes', async () => {
  const k = await a.post('/api/integrations/connect', { system: 'cerebro' }); const r = await client(ctx.base).get('/api/integrations/lorler/v1/indicators', { authorization: `Bearer ${k.data.key}` });
  assert.equal(r.status, 200); assert.ok('cash_balance' in r.data && r.data.payable && r.data.month); assert.equal(r.data.tax.companies, 1); assert.equal(typeof r.data.tax.next_30d, 'number');
});
test('radar: lê o formato real do DOU, não duplica, registra falha sem fingir e marca leitura por organização', async () => {
  const { refreshRadar, parseDou } = await import('../src/lib/radar.js'); const html = fs.readFileSync(new URL('./fixtures/dou-busca.html', import.meta.url), 'utf8');
  const l = parseDou(html); assert.ok(l.length >= 2); assert.match(l[0].url, /^https:\/\/www\.in\.gov\.br\/web\/dou\/-\//); assert.ok(!/[<>]/.test(l[0].excerpt)); assert.throws(() => parseDou('<html></html>'));
  const ok = async () => ({ ok: true, text: async () => html }); const r = await refreshRadar({ force: true, fetcher: ok }); assert.equal(r.found, l.length); assert.equal((await refreshRadar({ force: true, fetcher: ok })).found, 0);
  assert.equal((await refreshRadar({ fetcher: ok })).skipped, true);
  const x = (await a.get('/api/contador/radar')).data; assert.equal(x.items.length, l.length); assert.equal((await a.post(`/api/contador/radar/${x.items[0].id}`, { status: 'ciente' })).status, 200);
  assert.equal((await a.get('/api/contador/radar?pending=1')).data.items.length, l.length - 1); assert.equal((await b.get('/api/contador/radar?pending=1')).data.items.length, l.length);
  await refreshRadar({ force: true, fetcher: async () => ({ ok: false, status: 503 }) }); assert.equal((await a.get('/api/contador/sources')).data.public[0].status, 'falhou');
});
test('CNAE: busca por palavra (sem acento), por código e sugestão de anexo', async () => {
  const { searchCnae, suggestAnnex } = await import('../src/routes/contador.js'); const s = (id, sid) => ({ classe: { grupo: { divisao: { secao: { id: sid, descricao: 'X' } } } }, id });
  const all = [{ ...s('6203100', 'J'), descricao: 'DESENVOLVIMENTO E LICENCIAMENTO DE PROGRAMAS DE COMPUTADOR NÃO CUSTOMIZÁVEIS', atividades: ['SOFTWARE NÃO CUSTOMIZÁVEL; LICENCIAMENTO DE'] }, { ...s('9602501', 'S'), descricao: 'CABELEIREIROS, MANICURE E PEDICURE', atividades: ['SALÃO DE BELEZA; SERVIÇOS DE', 'BARBEARIA; SERVIÇOS DE'] }];
  assert.equal(searchCnae(all, 'salao')[0].code, '9602-5/01'); assert.equal(searchCnae(all, '6203')[0].annex, 'R'); assert.equal(searchCnae(all, 'nao existe').length, 0); assert.equal(suggestAnnex('4322-3/02', 'F'), 'III'); assert.equal(suggestAnnex('4520-0/01', 'G'), 'III'); assert.equal(suggestAnnex('4120-4/00', 'F'), 'IV');
});
test('isolamento e permissões: outra organização e perfil sem acesso não veem nem mexem', async () => {
  const i = (await a.get('/api/contador/items')).data.items[0];
  assert.equal((await b.get(`/api/contador?company_id=${co}`)).status, 404); assert.equal((await b.put(`/api/contador/profile?company_id=${co}`, { regime: 'mei' })).status, 404);
  for (const p of ['approve', 'done', 'reopen']) assert.equal((await b.post(`/api/contador/items/${i.id}/${p}`, { amount: 1 })).status, 404, p);
  await b.put('/api/contador/profile', { regime: 'mei' }); assert.ok(!(await b.get('/api/contador/items')).data.items.some((x) => x.id === i.id)); assert.ok(coB);
  assert.equal((await client(ctx.base).get('/api/contador')).status, 401);
  const paper = (await a.get('/api/contador/papers')).data.items[0]; assert.equal((await b.del(`/api/contador/papers/${paper.id}`)).status, 404);
  const { pool } = await import('../src/db.js'); for (const t of ['tax_profiles', 'tax_items', 'tax_months', 'tax_papers', 'law_reads', 'personal_tax_items']) assert.equal((await pool.query(`select count(*)::int n from ${t}`)).rows[0].n, 0, t); // sem organização na transação, a RLS esconde tudo
});
test('perfis: colaborador não abre; auditor vê e não altera', async () => {
  for (const [k, see] of [['colaborador', 403], ['auditor', 200]]) {
    const u = await a.post('/api/users', { name: k, email: `${k}@exemplo.com`, role_key: k }); assert.ok(u.status < 300, JSON.stringify(u.data));
    await ctx.pool.query("update users set must_change_password=false, password_hash=(select password_hash from users where email='dono1@exemplo.com') where email=$1", [`${k}@exemplo.com`]);
    const c = client(ctx.base); assert.equal((await c.post('/api/auth/login', { email: `${k}@exemplo.com`, password: PASS })).status, 200); assert.equal((await c.get('/api/contador')).status, see); assert.equal((await c.put('/api/contador/profile', { regime: 'mei' })).status, 403);
  }
});
test('IR pessoal: conta certa e só para quem está no espaço', async () => {
  const s = (await a.post('/api/personal/spaces', { name: 'Minha casa' })).data.id; const add = (b2) => a.post(`/api/personal/spaces/${s}/ir`, { year: 2026, ...b2 });
  assert.equal((await add({ kind: 'renda', description: 'Pró-labore', amount: 93600, has_receipt: true })).status, 201); await add({ kind: 'inss', description: 'INSS', amount: 7920 }); await add({ kind: 'irrf', description: 'IR retido', amount: 4560.24 }); await add({ kind: 'saude', description: 'Plano', amount: 8640 });
  await add({ kind: 'educacao', description: 'Escola 1', person: 'Ana', amount: 3000 }); await add({ kind: 'educacao', description: 'Escola 2', person: 'Ana', amount: 2000 }); await add({ kind: 'dependente', description: 'Ana' });
  const r = (await a.get(`/api/personal/spaces/${s}/ir?year=2026`)).data; assert.equal(r.result.completo.tax, 8676.18); assert.equal(r.result.education_used, 3561.5); assert.equal(r.missing_receipts, 5);
  assert.equal((await b.get(`/api/personal/spaces/${s}/ir`)).status, 404); assert.equal((await b.post(`/api/personal/spaces/${s}/ir`, { year: 2026, kind: 'renda', description: 'x', amount: 1 })).status, 404);
});
test('organização antiga ganha as permissões novas, e a volta da migração funciona', async () => {
  const { upgradeOrganizations } = await import('../src/permissions.js'); const { orgTx } = await import('../src/db.js'); const all = async (t, p) => (await ctx.pool.query(t, p)).rows; const org = (await a.get('/api/auth/me')).data.org.id;
  await ctx.pool.query("update roles set permissions = array_remove(array_remove(permissions,'contador.visualizar'),'contador.gerenciar') where org_id=$1", [org]); await ctx.pool.query('update organizations set perm_version=3 where id=$1', [org]); await upgradeOrganizations(orgTx, all);
  const has = (await all("select key, permissions @> array['contador.visualizar'] as v from roles where org_id=$1", [org])).filter((r) => r.v).map((r) => r.key).sort(); assert.deepEqual(has, ['administrador', 'auditor', 'contador', 'dono', 'financeiro', 'gestor']);
  await ctx.pool.query(fs.readFileSync(new URL('../src/migrations/rollback/011_contador.down.sql', import.meta.url), 'utf8')); assert.ok(Number((await a.get('/api/titles?kind=receber')).data.items.length) >= 1);
  await (await import('../src/migrate.js')).migrate(); assert.equal((await a.get('/api/contador')).data.profile, null);
});
