// Conexão com 1 código e acompanhamento dos lançamentos do ORBI, ANIBI, TORVEN e APOLVEN.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, client, signup } from './helpers.js';

let env; let A; let H; let conn;
const day = (n = 0) => new Date(Date.now() - 3 * 3600e3 + n * 86400e3).toISOString().slice(0, 10);
const api = (path, body, h = H) => fetch(`${env.base}/api/integrations/lorler/v1${path}`, { method: body ? 'POST' : 'GET', headers: { ...h, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }).then(async (r) => ({ status: r.status, data: await r.json() }));
const send = async (...items) => { const r = await api('/movements', { items }); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };
const titles = async () => (await A.get('/api/titles?kind=receber&status=todos')).data.items.concat((await A.get('/api/titles?kind=pagar&status=todos')).data.items);
const one = async (desc) => (await titles()).find((t) => t.description === desc);
const accounts = async () => (await A.get('/api/accounts')).data.items || (await A.get('/api/accounts')).data;
const venda = (id, extra = {}) => ({ external_id: id, kind: 'receber', description: `Venda ${id}`, amount: 100, due_date: day(), category_name: 'Serviços', paid: { paid_at: day() }, ...extra });

before(async () => { env = await boot(); A = await signup(env.base, 1); });
after(async () => { await env.close(); });

test('conectar gera link de 1 clique para os quatro sistemas; hello confirma a empresa', async () => {
  for (const system of ['anibi', 'torven', 'apolven', 'orbi']) {
    conn = (await A.post('/api/integrations/connect', { system })).data;
    assert.match(conn.connect_url, new RegExp(`^https://${system}\\.lorler\\.com\\.br/configuracoes/cifren#codigo=LORLER1\\.`));
    H = { authorization: `Bearer ${conn.key}` };
    const h = await api('/hello');
    assert.equal(h.status, 200); assert.equal(h.data.system, system); assert.equal(h.data.company, 'Empresa 1'); assert.deepEqual(h.data.features, ['movements']); assert.match(h.data.account, /^[0-9a-f]{24}$/);
  }
  assert.equal((await A.post('/api/integrations/connect', { system: 'cerebro' })).data.connect_url, null);
});

test('venda paga entra baixada na conta "ORBI (movimento)" e com a categoria certa; reenvio não duplica', async () => {
  const taxa = { external_id: 's:1', kind: 'pagar', description: 'Taxa cartão', amount: 3.5, due_date: day(), category_name: 'Taxas de cartão', paid: { paid_at: day() } };
  let r = await send(venda('1'), taxa); assert.equal(r.created, 2, JSON.stringify(r));
  r = await send(venda('1'), taxa); assert.equal(r.unchanged, 2);
  const t = await one('Venda 1'); assert.equal(t.status, 'pago'); assert.equal(t.category.name, 'Prestação de serviços');
  assert.equal((await one('Taxa cartão')).category.name, 'Tarifas de maquininha');
  const acc = (await accounts()).find((a) => a.name === 'ORBI (movimento)'); assert.equal(Number(acc.balance), 96.5);
});

test('venda corrigida refaz a baixa; desfeita lá, estorna e cancela aqui; o caixa volta', async () => {
  let r = await send(venda('1', { amount: 80 })); assert.equal(r.updated, 1);
  assert.equal((await one('Venda 1')).paid_amount, 80);
  r = await send(venda('1', { amount: 80, paid: null })); assert.equal(r.updated, 1); assert.equal((await one('Venda 1')).status, 'aberto');
  r = await send(venda('1', { amount: 80 })); assert.equal((await one('Venda 1')).status, 'pago');
  r = await send(venda('1', { amount: 80, status: 'cancelado' })); assert.equal(r.cancelled, 1, JSON.stringify(r));
  assert.equal((await one('Venda 1')).status, 'cancelado');
  assert.equal(Number((await accounts()).find((a) => a.name === 'ORBI (movimento)').balance), -3.5);
  r = await send(venda('1', { amount: 80 })); assert.equal(r.updated, 1); assert.equal((await one('Venda 1')).status, 'pago');
});

test('conta em aberto vira a receber; baixa feita por uma pessoa no CIFREN não é desfeita', async () => {
  await send(venda('2', { paid: null, due_date: day(10), counterparty: { name: 'Maria' } }));
  const t = await one('Venda 2'); assert.equal(t.status, 'aberto'); assert.equal(t.counterparty.name, 'Maria');
  const acc = (await accounts())[0];
  assert.equal((await A.post(`/api/titles/${t.id}/settle`, { account_id: acc.id, paid_at: day(), amount: 100, method: 'pix' })).status, 200);
  assert.equal((await send(venda('2', { paid: null, due_date: day(10) }))).unchanged, 1); assert.equal((await one('Venda 2')).status, 'pago');
  const r = await send(venda('2', { status: 'cancelado' })); assert.equal(r.items[0].result, 'conflict'); assert.equal((await one('Venda 2')).status, 'pago');
  await send(venda('3', { paid: null })); const c = await one('Venda 3');
  await A.post(`/api/titles/${c.id}/cancel`, { reason: 'lançado errado' });
  assert.equal((await send(venda('3'))).unchanged, 1); assert.equal((await one('Venda 3')).status, 'cancelado');
});

test('despesa paga com alçada espera a aprovação e não é baixada pelo reenvio', async () => {
  assert.equal((await A.post('/api/approval-rules', { entity: 'title', min_amount: 1000 })).status, 201);
  const d = { external_id: 'd1', kind: 'pagar', description: 'Aluguel do salão', amount: 2000, due_date: day(), category_name: 'Aluguel', paid: { paid_at: day() } };
  let r = await send(d); assert.equal(r.items[0].pending, true);
  r = await send(d); assert.equal(r.items[0].pending, true); assert.equal((await one('Aluguel do salão')).status, 'aberto');
  await env.pool.query("begin; select set_config('app.org_id', (select id::text from organizations order by created_at limit 1), true); update titles set approval_status='aprovado' where external_id='d1'; commit");
  r = await send(d); assert.equal(r.items[0].pending, undefined); assert.equal((await one('Aluguel do salão')).status, 'pago');
});

test('com duas empresas, é preciso escolher a empresa; a conexão antiga continua presa à primeira', async () => {
  assert.equal((await A.post('/api/companies', { name: 'Filial' })).status, 201);
  assert.equal((await A.post('/api/integrations/connect', { system: 'torven' })).status, 400);
  assert.equal((await send(venda('9'))).created, 1); // ORBI conectado antes segue funcionando
  assert.equal((await one('Venda 9')).company.name, 'Empresa 1');
  const h = await api('/hello'); assert.equal(h.data.org, 'Empresa 1');
});
