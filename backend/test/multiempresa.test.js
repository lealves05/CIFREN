// Várias empresas na mesma organização: quem é de uma não vê NADA da outra. O teste cria a empresa B cheia de dados marcados
// com um código secreto, entra como usuário da empresa A (até com perfil Dono) e varre todas as rotas de leitura atrás do código.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { boot, client, signup, PASS } from './helpers.js';
import * as T from '../src/lib/tax.js';

const MARK = 'ZEBRA77'; let ctx; let dono; let A; let B; const ids = {}; const u = {};
const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date()); const month = day.slice(0, 7);
const ok = (r, m = '') => { assert.ok(r.status < 300, `${m} ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
async function enter(name, role_key, company_ids) {
  const email = `${name}@exemplo.com`; ids[name] = ok(await dono.post('/api/users', { name: name.startsWith('b') ? `${MARK} ${name}` : name, email: name.startsWith('b') ? `${MARK}.${email}` : email, role_key, company_ids }), name).id;
  await ctx.pool.query("update users set must_change_password=false, password_hash=(select password_hash from users where email='dono1@exemplo.com') where id=$1", [ids[name]]);
  const c = client(ctx.base); ok(await c.post('/api/auth/login', { email: name.startsWith('b') ? `${MARK}.${email}` : email, password: PASS }), `login ${name}`); return c;
}
before(async () => {
  ctx = await boot(); dono = await signup(ctx.base, 1); A = ok(await dono.get('/api/companies')).items[0].id; B = ok(await dono.post('/api/companies', { name: `${MARK} Ltda`, document: '98.765.432/0001-10' })).id;
  u.a = await enter('admin-a', 'administrador', [A]); u.d = await enter('dono-a', 'dono', [A]); u.b = await enter('b-admin', 'administrador', [B]); u.ab = await enter('contadora', 'contador', [A, B]);
  const acc = ok(await u.b.post('/api/accounts', { company_id: B, name: `${MARK} Banco`, type: 'banco', opening_balance: 777, opening_date: '2020-01-01' })); ids.accounts = acc.id;
  ids.counterparties = ok(await u.b.post('/api/counterparties', { name: `${MARK} Cliente`, notes: MARK, email: `${MARK}@x.com` })).id; ids['cost-centers'] = ok(await u.b.post('/api/cost-centers', { name: `${MARK} CC` })).id; ids.categories = ok(await u.b.post('/api/categories', { name: `${MARK} Cat`, type: 'despesa' })).id;
  ids.titles = ok(await u.b.post('/api/titles', { kind: 'pagar', company_id: B, description: `${MARK} conta`, due_date: day, amount: 77777, counterparty_id: ids.counterparties, category_id: ids.categories, cost_center_id: ids['cost-centers'] })).ids[0];
  const rec = ok(await u.b.post('/api/titles', { kind: 'receber', company_id: B, description: `${MARK} venda`, due_date: '2026-01-10', amount: 77777 })).ids[0]; ok(await u.b.post(`/api/titles/${ids.titles}/settle`, { account_id: acc.id, paid_at: day, amount: 7 })); assert.ok(rec);
  ids.recurring = ok(await u.b.post('/api/recurring', { company_id: B, kind: 'pagar', name: `${MARK} aluguel`, frequency: 'mensal', due_day: 5, start_date: day, estimate_method: 'fixo', estimated_amount: 77 }), 'recorrente').id;
  ids.purchases = ok(await u.b.post('/api/purchases', { company_id: B, title: `${MARK} compra`, items: [{ description: MARK, quantity: 1, unit_price: 5, qty: 1 }] }), 'compra').id;
  ids.expenses = ok(await u.b.post('/api/expenses', { company_id: B, title: `${MARK} despesa`, items: [{ description: MARK, amount: 5, date: day }] }), 'despesa').id;
  await dono.post('/api/members/fees', { amount: 77, effective_month: `${T.addMonths(month, -2)}-01` }); await dono.post('/api/members/fees', { amount: 77, effective_month: T.addMonths(month, -2) });
  ids.members = ok(await u.b.post('/api/members', { company_id: B, name: `${MARK} associado`, start_month: T.addMonths(month, -2), due_day: 1, monthly_fee: 77 }), 'associado').id;
  ids.documents = ok(await u.b.post('/api/documents', { company_id: B, filename: `${MARK}.pdf`, mime: 'application/pdf', content_base64: Buffer.from('%PDF-1.4 teste').toString('base64') }), 'documento').id;
  ok(await u.b.put('/api/contador/profile', { regime: 'simples', annex: 'III', opened_on: '2020-01-01', people: [{ name: `${MARK} Sócio`, kind: 'socio', gross: 7000 }] })); ids.items = ok(await u.b.get('/api/contador/items')).items[0].id; ids.papers = ok(await u.b.post('/api/contador/papers', { kind: 'alvara', name: `${MARK} alvará` })).id;
  ok(await u.a.put('/api/contador/profile', { regime: 'mei' }));
  ok(await dono.post('/api/approval-rules', { entity: 'title', company_id: B, min_amount: 77.77 }));
});
after(() => ctx.close());

/** Todas as rotas GET, lidas do próprio código: rota nova entra no teste sozinha. */
function getRoutes() {
  const app = fs.readFileSync(new URL('../src/app.js', import.meta.url), 'utf8'); const out = []; const files = {};
  for (const m of app.matchAll(/import (?:\{([^}]+)\}|(\w+)) from '\.\/routes\/(\w+)\.js'/g)) for (const n of (m[1] || m[2]).split(',')) files[n.trim()] = [m[3], m[2] ? 'r' : n.trim()];
  for (const m of app.matchAll(/priv\.use\('(\/[\w-]+)', (\w+)\)/g)) {
    if (m[1] === '/personal') continue; const [file, v] = files[m[2]]; const src = fs.readFileSync(new URL(`../src/routes/${file}.js`, import.meta.url), 'utf8');
    for (const g of src.matchAll(new RegExp(`(?:^|\\n)${v}\\.get\\('([^']+)'`, 'g'))) out.push([m[1], g[1]]); if (['counterparties', 'categories', 'cost-centers'].includes(m[1].slice(1))) out.push([m[1], '/']);
  }
  return out;
}
test('varredura: nenhuma rota de leitura mostra a empresa B para quem é da A (nem para um Dono limitado)', async () => {
  const routes = getRoutes(); assert.ok(routes.length > 60, `só ${routes.length} rotas`); let seen = 0; const leaks = [];
  for (const [base, path] of routes) {
    const id = ids[path.startsWith('/papers') ? 'papers' : base.slice(1)] || ids.titles; const url = `/api${base}${path.replace(/:\w+/g, id)}`.replace(/\/$/, ''); const extra = ['', `?company_id=${B}`, '?status=todos&active=all&kind=pagar', '?kind=receber&status=todos'];
    if (/radar|cnae|cnpj|support/.test(url)) continue;
    for (const e of extra) for (const who of ['a', 'd']) { const r = await u[who].get(url + e); if (JSON.stringify(r.data).includes(MARK) || (e.includes(B) && r.status === 200 && JSON.stringify(r.data).includes('77777'))) leaks.push(`${who} ${url}${e}`); }
    if (JSON.stringify((await dono.get(`${url}?status=todos`)).data).includes(MARK)) seen++;
  }
  assert.deepEqual(leaks, []); assert.ok(seen >= 20, `o dono do grupo deveria ver a empresa B em muitas telas; viu em ${seen}`);
});
test('gravação: quem é da A não altera, apaga, paga nem aprova nada da B', async () => {
  const w = [['put', `/companies/${B}`, { name: 'x' }], ['del', `/companies/${B}`], ['post', '/companies', { name: 'nova' }], ['put', `/counterparties/${ids.counterparties}`, { name: 'x' }], ['del', `/counterparties/${ids.counterparties}`], ['put', `/cost-centers/${ids['cost-centers']}`, { name: 'x' }], ['put', `/categories/${ids.categories}`, { name: 'x' }],
    ['put', `/accounts/${ids.accounts}`, { name: 'x' }], ['put', `/titles/${ids.titles}`, { description: 'x' }], ['post', `/titles/${ids.titles}/cancel`, { reason: 'teste' }], ['post', `/titles/${ids.titles}/settle`, { account_id: ids.accounts, paid_at: day, amount: 1 }], ['put', `/users/${ids['b-admin']}`, { active: false }], ['post', `/users/${ids['b-admin']}/reset-password`], ['put', `/users/${ids.contadora}`, { active: false }],
    ['put', `/users/${ids['admin-a']}`, { company_ids: null }], ['put', `/users/${ids['admin-a']}`, { company_ids: [A, B] }], ['post', '/users', { name: 'zz', email: 'zz@exemplo.com', role_key: 'financeiro', company_ids: [B] }], ['post', '/users', { name: 'zz', email: 'zz@exemplo.com', role_key: 'financeiro' }],
    ['post', `/contador/items/${ids.items}/approve`, { amount: 1 }], ['post', `/contador/items/${ids.items}/done`], ['del', `/contador/papers/${ids.papers}`], ['put', `/contador/profile?company_id=${B}`, { regime: 'mei' }], ['post', '/titles', { kind: 'pagar', company_id: A, description: 'x', due_date: day, amount: 1, counterparty_id: ids.counterparties }],
    ['post', '/integrations/connect', { system: 'orbi' }], ['put', '/security', { require_mfa: true }], ['put', '/ai/settings', { enabled: false }], ['post', '/approval-rules', { entity: 'title', min_amount: 1 }], ['post', '/roles', { name: 'Perfil novo', permissions: [] }], ['put', `/members/${ids.members}`, { name: 'x' }], ['del', `/members/${ids.members}`], ['post', `/documents/${ids.documents}/discard`], ['put', `/recurring/${ids.recurring}`, { name: 'x' }], ['post', `/purchases/${ids.purchases}/cancel`, { reason: 'teste' }]];
  for (const who of ['a', 'd']) for (const [m, p, body] of w) { const r = await u[who][m](`/api${p}`, body); assert.ok(r.status >= 400 && r.status < 500, `${who} ${m} ${p}: ${r.status} ${JSON.stringify(r.data)}`); assert.ok(!JSON.stringify(r.data).includes(MARK), p); }
  const t = ok(await u.b.get(`/api/titles/${ids.titles}`)); assert.equal(t.description, `${MARK} conta`); assert.equal(t.status, 'parcial'); assert.equal((await u.b.get('/api/companies')).data.items.length, 1);
});
test('banco: mesmo uma consulta sem filtro, no escopo da A, não devolve linha da B; lista vazia não enxerga nada', async () => {
  const { orgTx } = await import('../src/db.js'); const { runScoped } = await import('../src/scope.js'); const org = ok(await dono.get('/api/auth/me')).org.id;
  const tables = (await ctx.pool.query("select tablename from pg_policies where policyname in ('company_isolation','company_see')")).rows.map((r) => r.tablename); assert.ok(tables.length >= 25);
  for (const t of tables) { const n = (s) => runScoped(s, () => orgTx(org, async (db) => JSON.stringify(await db.all(`select x.* from ${t} x`)))); assert.ok(!(await n([A])).includes(MARK), t); if (!['approval_rules', 'categories'].includes(t)) assert.equal(await n([]), '[]', t); }
  // toda tabela de negócio com company_id precisa da regra (tabela nova sem ela quebra o teste)
  const miss = (await ctx.pool.query("select c.table_name from information_schema.columns c where c.table_schema='public' and c.column_name='company_id' and c.table_name not in ('integration_keys') and not exists (select 1 from pg_policies p where p.tablename=c.table_name and p.policyname='company_isolation')")).rows; assert.deepEqual(miss, []);
  await assert.rejects(runScoped([A], () => orgTx(org, (db) => db.query("insert into titles (org_id, company_id, kind, description, due_date, amount) values ($1,$2,'pagar','x',$3,1)", [org, B, day]))));
});
test('quem cuida das duas vê as duas; o dono vê tudo; pedidos ao mesmo tempo não se misturam', async () => {
  assert.equal(ok(await u.ab.get('/api/companies')).items.length, 2); assert.ok(JSON.stringify(ok(await u.ab.get('/api/titles?status=todos'))).includes(MARK));
  const r = await Promise.all(Array.from({ length: 60 }, (_, i) => (i % 2 ? u.b : u.a).get('/api/titles?status=todos'))); r.forEach((x, i) => assert.equal(JSON.stringify(x.data).includes(MARK), i % 2 === 1, `pedido ${i}`));
});
test('cliente dividido: a A vê o cadastro que usa, sem as observações, e não altera', async () => {
  const c = ok(await dono.post('/api/counterparties', { name: 'Fornecedor comum', notes: 'segredo do grupo' })); const list = async () => ok(await u.a.get('/api/counterparties')).items.find((x) => x.id === c.id); assert.equal(await list(), undefined);
  ok(await dono.post('/api/titles', { kind: 'pagar', company_id: A, description: 'uso', due_date: day, amount: 1, counterparty_id: c.id })); const x = await list(); assert.equal(x.notes, null); assert.equal(x.can_edit, false); assert.equal((await u.a.put(`/api/counterparties/${c.id}`, { name: 'y' })).status, 404);
  ok(await dono.put(`/api/counterparties/${c.id}`, { company_ids: [A] })); ok(await u.a.put(`/api/counterparties/${c.id}`, { name: 'Agora é da A' }));
});
test('cada empresa com o seu ORBI: mesma numeração, sem misturar, e a chave não alcança a outra', async () => {
  const send = (key, doc) => client(ctx.base).post('/api/integrations/lorler/v1/movements', { items: [{ external_id: 'venda-1', kind: 'receber', description: doc ? 'invasão' : 'Venda', amount: 10, due_date: day, ...(doc ? { company_document: doc } : {}) }] }, { authorization: `Bearer ${key}` });
  const ka = ok(await dono.post('/api/integrations/connect', { system: 'orbi', company_id: A })).key; const kb = ok(await dono.post('/api/integrations/connect', { system: 'orbi', company_id: B })).key;
  assert.equal(ok(await send(ka)).created, 1); assert.equal(ok(await send(kb)).created, 1); assert.equal(ok(await send(ka)).unchanged, 1); assert.equal(ok(await send(ka, '98.765.432/0001-10')).errors, 1);
  const ind = ok(await client(ctx.base).get('/api/integrations/lorler/v1/indicators', { authorization: `Bearer ${ka}` })); assert.ok(!JSON.stringify(ind).includes('777')); assert.equal(ind.receivable.total, 10);
  assert.equal(ok(await dono.get('/api/integrations')).systems.find((s) => s.system === 'orbi').connections.length, 2); assert.equal((await dono.post('/api/integrations/connect', { system: 'rusten', company_id: A })).status, 400);
});
test('nome do grupo: quem é da B não lê o nome da empresa A no topo', async () => {
  const me = ok(await u.b.get('/api/auth/me')); assert.ok(!JSON.stringify(me).includes('Empresa 1')); assert.equal(me.org.name, `${MARK} Ltda`); assert.equal(ok(await dono.get('/api/auth/me')).org.name, 'Empresa 1');
});
test('auditoria: cada um vê a da sua empresa, a corrente continua íntegra, e o último dono geral não some', async () => {
  const a = ok(await u.a.get('/api/audit?limit=200')).items; assert.ok(a.length > 0); assert.ok(!a.some((e) => e.action === 'login')); assert.ok(ok(await u.b.get('/api/audit?limit=200')).items.some((e) => e.summary.includes(MARK)));
  const { orgTx } = await import('../src/db.js'); const { verifyChain } = await import('../src/audit.js'); const me = ok(await dono.get('/api/auth/me')); assert.equal((await orgTx(me.org.id, verifyChain)).ok, true);
  assert.equal((await dono.put(`/api/users/${me.user.id}`, { company_ids: [A] })).status, 409);
});
test('avisos e relatório semanal: só da própria empresa', async () => {
  const { orgTx } = await import('../src/db.js'); const org = ok(await dono.get('/api/auth/me')).org.id; const { weeklyReport } = await import('../src/lib/members.js'); const { taxAlerts } = await import('../src/lib/accountant.js');
  await ctx.pool.query('select 1'); await orgTx(org, async (db) => { await db.query("insert into member_settings (org_id, report_weekly, report_weekday) values ($1, true, 1) on conflict (org_id) do update set report_weekly=true, report_weekday=1", [org]); await weeklyReport(db, { hour: 10, weekday: 1, orgName: 'x' }); await taxAlerts(db); });
  const rep = async (c) => ok(await c.get('/api/notifications')).items.find((n) => n.kind === 'associados')?.title; assert.equal(await rep(u.a), 'Nenhum associado em atraso'); assert.match(await rep(u.b), /1 associado/); assert.ok(!JSON.stringify(ok(await u.a.get('/api/notifications'))).includes(MARK));
});
test('volta da migração funciona e a ida de novo também', async () => {
  await ctx.pool.query("update integration_keys set revoked_at=now()"); await dono.post('/api/titles/none'); const org = ok(await dono.get('/api/auth/me')).org.id; const { orgTx } = await import('../src/db.js'); await orgTx(org, (db) => db.query("update titles set external_id=null where source='orbi'"));
  await ctx.pool.query(fs.readFileSync(new URL('../src/migrations/rollback/012_visao_por_empresa.down.sql', import.meta.url), 'utf8')); await (await import('../src/migrate.js')).migrate();
  assert.ok(!JSON.stringify(ok(await u.a.get('/api/counterparties'))).includes(MARK)); assert.ok(JSON.stringify(ok(await u.b.get('/api/counterparties'))).includes(MARK)); // cadastros antigos ganham a empresa pelo uso
});
