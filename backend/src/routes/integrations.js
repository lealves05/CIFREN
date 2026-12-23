// Integração com os sistemas LORLER (ORBI, TORVEN, RUSTEN, APOLVEN, ANIBI, Cérebro).
// Chave por sistema (ck_<sistema>_…), guardada só como hash e mostrada uma única vez.
// Recebimento: POST /api/integrations/lorler/v1/movements (idempotente por external_id); leitura de indicadores para o Cérebro.
import { Router } from 'express';
import { z } from 'zod';
import { q, one, orgTx } from '../db.js';
import { HttpError, parse, uuidParam, today, round2, addInterval } from '../util.js';
import { need, needAllCompanies } from '../auth.js';
import { audit } from '../audit.js';
import { runScoped } from '../scope.js';
import { sha256, randomToken } from '../secrets.js';
import { limitByKey } from '../security.js';
import { applyMovement } from '../lib/movements.js';
import { taxIndicators } from '../lib/accountant.js';
import { BALANCE_SQL } from './cadastros.js';
import { PAID } from './titles.js';
import { upsertMember, applyEntry, settingsOf, accountOf, DEFAULTS as RUSTEN_DEFAULTS } from '../lib/rusten.js';

const SYSTEMS = ['orbi', 'torven', 'rusten', 'apolven', 'anibi', 'cerebro'];
const SCOPES = { cerebro: ['indicators:read'], rusten: ['movements:write', 'indicators:read', 'members:write'], default: ['movements:write', 'indicators:read'] };
const SYSTEM_NAMES = { orbi: 'ORBI', torven: 'TORVEN', rusten: 'RUSTEN', apolven: 'APOLVEN', anibi: 'ANIBI', cerebro: 'Cérebro' };
const SYSTEM_URL = (s) => `https://${s}.lorler.com.br`;
/** Código de conexão: endpoint + chave + organização num texto só (o outro sistema só cola ou abre o link). */
const connectCode = ({ key, system, org }) => `LORLER1.${Buffer.from(JSON.stringify({ u: `${publicBase()}/api/integrations/lorler/v1`, k: key, o: org, s: system })).toString('base64url')}`;
// cada empresa do grupo pode ter o próprio sistema; o RUSTEN (associados e fiado) e o Cérebro continuam um por grupo
const PER_COMPANY = ['orbi', 'torven', 'apolven', 'anibi'];
const actor = (req) => ({ id: req.user.id, name: req.user.name });
const publicBase = () => (process.env.PUBLIC_URL || 'https://cifren.lorler.com.br').replace(/\/+$/, '');

export const integrations = Router();
integrations.get('/', need('integracoes.gerenciar'), needAllCompanies, async (req, res) => {
  const items = (await q(`select id, company_id, system, name, prefix, scopes, settings, created_at, last_used_at, last_sync_at, revoked_at is null as active from integration_keys
      where org_id=$1 order by revoked_at nulls first, created_at desc`, [req.orgId])).rows;
  const stats = await orgTx(req.orgId, async (db) => ({
    rusten: await db.one(`select (select count(*)::int from members where source='rusten') as members,
        (select count(*)::int from members where source='rusten' and status='ativo') as active_members,
        (select count(*)::int from member_account where source='rusten') as entries,
        (select coalesce(round(sum(t.amount - ${PAID}),2),0) from titles t where t.source='rusten' and t.external_id like 'acc:%' and t.status in ('aberto','parcial')) as fiado_open`),
  }));
  const systems = Object.keys(SYSTEM_NAMES).map((sys) => {
    const k = items.find((x) => x.system === sys && x.active);
    return { system: sys, name: SYSTEM_NAMES[sys], url: SYSTEM_URL(sys), connected: !!k, per_company: PER_COMPANY.includes(sys), connections: items.filter((x) => x.system === sys && x.active).map((x) => ({ key_id: x.id, company_id: x.company_id, prefix: x.prefix, last_used_at: x.last_used_at, account_id: x.settings?.account_id || null })), key_id: k?.id || null, prefix: k?.prefix || null, connected_at: k?.created_at || null,
      last_used_at: k?.last_used_at || null, settings: sys === 'rusten' ? { ...RUSTEN_DEFAULTS, ...(k?.settings || {}) } : (k?.settings || {}),
      features: sys === 'rusten' ? ['Associados (etiqueta Associado no cliente)', 'Fiado e crédito do cliente', 'Pagamentos recebidos no CIFREN voltam ao RUSTEN']
        : sys === 'cerebro' ? ['Indicadores do financeiro (só leitura)'] : ['Vendas, recebimentos e despesas do sistema entram sozinhos', 'Contas em aberto viram contas a pagar e a receber', 'Desfez lá, o CIFREN estorna aqui'],
      stats: sys === 'rusten' ? { members: stats.rusten.members, active_members: stats.rusten.active_members, entries: stats.rusten.entries, fiado_open: Number(stats.rusten.fiado_open) } : null };
  });
  res.json({ systems, items, endpoint: `${publicBase()}/api/integrations/lorler/v1` });
});
/** Conectar um sistema: gera a chave (a anterior do mesmo sistema é revogada) e devolve o código de conexão e o link para abrir o sistema já conectando. */
integrations.post('/connect', need('integracoes.gerenciar'), needAllCompanies, async (req, res) => {
  const d = parse(z.object({ system: z.enum(SYSTEMS), company_id: z.string().uuid().nullable().optional() }), req.body);
  let company = d.company_id || null;
  if (company && !PER_COMPANY.includes(d.system)) throw new HttpError(400, `O ${SYSTEM_NAMES[d.system]} tem uma conexão só para o grupo.`);
  const comp = company && await orgTx(req.orgId, (db) => db.one('select name from companies where id=$1 and active', [company])); if (company && !comp) throw new HttpError(400, 'Empresa inválida.');
  // uma empresa só: a conexão já nasce presa a ela (não quebra quando ele cadastrar a segunda); com várias, é preciso dizer qual
  if (!company && PER_COMPANY.includes(d.system)) {
    const all = await orgTx(req.orgId, (db) => db.all('select id from companies where active limit 2'));
    if (all.length > 1) throw new HttpError(400, `Escolha de qual empresa é este ${SYSTEM_NAMES[d.system]}.`, { code: 'COMPANY_REQUIRED' });
    company = all[0]?.id || null;
  }
  const key = `ck_${d.system}_${randomToken(30)}`;
  const prefix = key.slice(0, `ck_${d.system}_`.length + 4);
  const prev = (await q('update integration_keys set revoked_at=now() where org_id=$1 and system=$2 and (company_id is not distinct from $3 or company_id is null) and revoked_at is null returning settings', [req.orgId, d.system, company])).rows[0];
  const r = await one(`insert into integration_keys (org_id, system, name, prefix, key_hash, scopes, settings, created_by, company_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
    [req.orgId, d.system, `Conexão ${SYSTEM_NAMES[d.system]}${comp ? ` (${comp.name})` : ''}`.slice(0, 120), prefix, sha256(key), SCOPES[d.system] || SCOPES.default, prev?.settings || {}, req.user.id, company]);
  await orgTx(req.orgId, (db) => audit(db, { actor: actor(req), req, action: 'integracao.conectar', entity: 'integration', entityId: r.id, summary: `${SYSTEM_NAMES[d.system]}: novo código de conexão (${prefix}…)${prev ? '; conexão anterior encerrada' : ''}` }));
  const code = connectCode({ key, system: d.system, org: comp?.name || req.org.name });
  res.status(201).json({ id: r.id, prefix, key, code, connect_url: d.system === 'cerebro' ? null : `${SYSTEM_URL(d.system)}/configuracoes/cifren#codigo=${code}` });
});
integrations.put('/:id/settings', need('integracoes.gerenciar'), needAllCompanies, async (req, res) => {
  const id = uuidParam(req.params.id);
  const d = parse(z.object({ member_fees: z.boolean().optional(), fiado_due_days: z.coerce.number().int().min(0).max(365).optional(),
    account_id: z.string().uuid().nullable().optional(), company_id: z.string().uuid().nullable().optional() }), req.body);
  const k = await one('select settings, system from integration_keys where id=$1 and org_id=$2 and revoked_at is null', [id, req.orgId]);
  if (!k) throw new HttpError(404, 'Conexão não encontrada.');
  await orgTx(req.orgId, async (db) => {
    if (d.account_id && !(await db.one('select 1 from bank_accounts where id=$1 and active', [d.account_id]))) throw new HttpError(400, 'Conta não encontrada.');
    if (d.company_id && !(await db.one('select 1 from companies where id=$1 and active', [d.company_id]))) throw new HttpError(400, 'Empresa inválida.');
    await audit(db, { actor: actor(req), req, action: 'integracao.ajuste', entity: 'integration', entityId: id, summary: `${SYSTEM_NAMES[k.system]}: opções da conexão`, data: d });
  });
  await q('update integration_keys set settings = settings || $2::jsonb where id=$1', [id, JSON.stringify(d)]);
  res.json({ ok: true });
});
// compatível com a Fase B: criar chave avulsa
integrations.post('/', need('integracoes.gerenciar'), needAllCompanies, async (req, res) => {
  const d = parse(z.object({ system: z.enum(SYSTEMS), name: z.string().trim().min(2).max(80) }), req.body);
  const key = `ck_${d.system}_${randomToken(30)}`;
  const prefix = key.slice(0, `ck_${d.system}_`.length + 4);
  const r = await one(`insert into integration_keys (org_id, system, name, prefix, key_hash, scopes, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning id`,
    [req.orgId, d.system, d.name, prefix, sha256(key), SCOPES[d.system] || SCOPES.default, req.user.id]);
  await orgTx(req.orgId, (db) => audit(db, { actor: actor(req), req, action: 'integracao.chave_criada', entity: 'integration', entityId: r.id, summary: `${d.system.toUpperCase()}: ${d.name} (${prefix}…)` }));
  res.status(201).json({ id: r.id, key, prefix, code: connectCode({ key, system: d.system, org: req.org.name }) });
});
integrations.delete('/:id', need('integracoes.gerenciar'), needAllCompanies, async (req, res) => {
  const id = uuidParam(req.params.id);
  const r = await one('update integration_keys set revoked_at=now() where id=$1 and org_id=$2 and revoked_at is null returning system, prefix', [id, req.orgId]);
  if (!r) throw new HttpError(404, 'Chave não encontrada.');
  await orgTx(req.orgId, (db) => audit(db, { actor: actor(req), req, action: 'integracao.chave_revogada', entity: 'integration', entityId: id, summary: `${r.system.toUpperCase()} ${r.prefix}…` }));
  res.json({ ok: true });
});

// ---------------- API de recebimento (sem sessão; Bearer) ----------------
export const lorlerApi = Router();
async function bearer(req, res, scope) {
  const m = String(req.get('authorization') || '').match(/^Bearer\s+(ck_[a-z]+_[\w-]{20,80})$/);
  if (!m) throw new HttpError(401, 'Chave de integração ausente.');
  await limitByKey('integracao', sha256(m[1]).slice(0, 16), 120, 60, res);
  const k = await one('select id, org_id, company_id, system, scopes, settings from integration_keys where key_hash=$1 and revoked_at is null', [sha256(m[1])]);
  if (!k) throw new HttpError(401, 'Chave de integração inválida ou revogada.');
  if (![].concat(scope).some((x) => k.scopes.includes(x))) throw new HttpError(403, 'Esta chave não pode fazer isto.');
  q('update integration_keys set last_used_at=now(), last_sync_at=now() where id=$1', [k.id]).catch(() => {});
  return k;
}
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'data AAAA-MM-DD');
const movement = z.object({
  external_id: z.string().trim().min(1).max(120),
  kind: z.enum(['pagar', 'receber']),
  status: z.enum(['aberto', 'cancelado']).default('aberto'),
  company_document: z.string().max(20).optional().nullable(),
  description: z.string().trim().min(1).max(180),
  amount: z.coerce.number().positive().max(1e12),
  due_date: dateStr, competence_date: dateStr.optional().nullable(), document_number: z.string().max(60).optional().nullable(),
  counterparty: z.object({ name: z.string().trim().min(1).max(160), document: z.string().max(20).optional().nullable(), email: z.string().max(160).optional().nullable() }).optional().nullable(),
  category_name: z.string().trim().max(80).optional().nullable(),
  paid: z.object({ paid_at: dateStr, amount: z.coerce.number().positive().max(1e12).optional(), account_name: z.string().max(80).optional().nullable() }).optional().nullable(),
});
/** Chave de uma empresa: tudo que ela faz fica preso àquela empresa, também no banco. */
const keyed = (scope, fn) => async (req, res) => { const k = await bearer(req, res, scope); return runScoped(k.company_id ? [k.company_id] : null, () => fn(req, res, k)); };
lorlerApi.post('/movements', keyed('movements:write', async (req, res, k) => {
  const b = parse(z.object({ items: z.array(movement).min(1).max(500) }), req.body);
  const fakeReq = { orgId: k.org_id, user: null, ip: req.ip, get: (h) => req.get(h) };
  const results = [];
  for (const m of b.items) {
    try {
      const r = await orgTx(k.org_id, (db) => applyMovement(db, fakeReq, k, m));
      results.push(r);
    } catch (e) {
      results.push({ external_id: m.external_id, result: 'error', error: e instanceof HttpError ? e.message : 'Erro ao gravar este item.' });
      if (!(e instanceof HttpError)) console.error('[integracao]', e.message);
    }
  }
  const count = (r) => results.filter((x) => x.result === r).length;
  res.json({ created: count('created'), updated: count('updated'), cancelled: count('cancelled'), unchanged: count('unchanged'), errors: count('error') + count('conflict'), items: results });
}));
lorlerApi.get('/indicators', keyed('indicators:read', async (req, res, k) => {
  const day = today(); const in30 = addInterval(day, 'mensal', 1); const m0 = `${day.slice(0, 7)}-01`;
  const out = await orgTx(k.org_id, async (db) => {
    const cash = (await db.one(`select coalesce(sum(round(${BALANCE_SQL},2)),0) as v from bank_accounts a where a.active`)).v;
    const open = await db.all(`select t.kind, round(sum(case when t.due_date < $1 then t.amount - ${PAID} else 0 end),2) as overdue,
        round(sum(case when t.due_date between $1 and $2 then t.amount - ${PAID} else 0 end),2) as next_30d, round(sum(t.amount - ${PAID}),2) as total
      from titles t where t.status in ('aberto','parcial') group by t.kind`, [day, in30]);
    const month = await db.all(`select t.kind, round(sum(s.amount),2) as v from settlements s join titles t on t.id=s.title_id where s.reversed_at is null and s.paid_at >= $1 group by t.kind`, [m0]);
    const g = (arr, kind, f) => Number(arr.find((r) => r.kind === kind)?.[f] || 0);
    return { as_of: new Date().toISOString(), cash_balance: Number(cash),
      receivable: { overdue: g(open, 'receber', 'overdue'), next_30d: g(open, 'receber', 'next_30d'), total: g(open, 'receber', 'total') },
      payable: { overdue: g(open, 'pagar', 'overdue'), next_30d: g(open, 'pagar', 'next_30d'), total: g(open, 'pagar', 'total') },
      month: { received: g(month, 'receber', 'v'), paid: g(month, 'pagar', 'v'), result: round2(g(month, 'receber', 'v') - g(month, 'pagar', 'v')) },
      tax: await taxIndicators(db) };
  });
  res.json(out);
}));

// ---------------- RUSTEN: associados, fiado e crédito ----------------
/** Teste de conexão: o outro sistema confere a chave e mostra a quem está ligado. `account` muda se mudar a organização ou a empresa. */
lorlerApi.get('/hello', async (req, res) => {
  const k = await bearer(req, res, ['movements:write', 'members:write']);
  const o = await one('select name from organizations where id=$1', [k.org_id]);
  if (k.system === 'rusten') return res.json({ ok: true, system: k.system, org: o?.name || '', features: ['members', 'account', 'payments'], settings: { member_fees: settingsOf(k).member_fees } });
  const c = await runScoped(k.company_id ? [k.company_id] : null, () => orgTx(k.org_id, (db) => db.all('select id, name from companies where active order by created_at limit 2')));
  res.json({ ok: true, system: k.system, org: k.company_id ? c[0]?.name || '' : o?.name || '', company: c.length === 1 ? c[0].name : null, choose_company: c.length > 1,
    account: sha256(`${k.org_id}:${c.length === 1 ? c[0].id : ''}`).slice(0, 24), features: ['movements'] });
});
const memberItem = z.object({ external_id: z.coerce.string().trim().min(1).max(80), name: z.string().trim().min(1).max(160),
  cpf: z.string().regex(/^\d{11}$/).nullable().optional(), phone: z.string().max(30).nullable().optional(), email: z.string().max(200).nullable().optional(), active: z.boolean() });
lorlerApi.post('/members', async (req, res) => {
  const k = await bearer(req, res, 'members:write');
  const b = parse(z.object({ items: z.array(memberItem).min(1).max(200) }), req.body);
  const items = [];
  for (const it of b.items) {
    try { items.push({ external_id: it.external_id, ...(await orgTx(k.org_id, (db) => upsertMember(db, k, it))) }); }
    catch (e) { items.push({ external_id: it.external_id, result: 'error', error: { code: 'invalid', message: e instanceof HttpError ? e.message : 'Erro ao gravar.' } }); if (!(e instanceof HttpError)) console.error('[rusten/members]', e.message); }
  }
  res.json({ items });
});
const entryItem = z.object({ external_id: z.coerce.string().trim().min(1).max(80), customer_external_id: z.coerce.string().trim().min(1).max(80),
  kind: z.enum(['credito', 'uso_credito', 'fiado', 'pagamento_fiado', 'estorno', 'ajuste']), amount_cents: z.number().int().refine((v) => v !== 0 && Math.abs(v) <= 1e11, 'valor inválido'),
  reverses_external_id: z.coerce.string().max(80).nullable().optional(), reason: z.string().max(300).nullable().optional(), created_at: z.string().max(40) });
lorlerApi.post('/account', async (req, res) => {
  const k = await bearer(req, res, 'members:write');
  const b = parse(z.object({ items: z.array(entryItem).min(1).max(500) }), req.body);
  const items = [];
  for (const it of b.items) {
    try { items.push({ external_id: it.external_id, ...(await orgTx(k.org_id, (db) => applyEntry(db, k, it))) }); }
    catch (e) { items.push({ external_id: it.external_id, result: 'error', error: { code: 'invalid', message: e instanceof HttpError ? e.message : 'Erro ao gravar.' } }); if (!(e instanceof HttpError)) console.error('[rusten/account]', e.message); }
  }
  res.json({ items });
});
lorlerApi.get('/payments', async (req, res) => {
  const k = await bearer(req, res, 'members:write');
  const after = /^\d{1,18}$/.test(String(req.query.after || '')) ? String(req.query.after) : '0';
  const rows = await orgTx(k.org_id, (db) => db.all(`select f.id, f.type, f.customer_external_id, f.amount, f.paid_at, f.note,
        (select o.id from integration_feed o where o.settlement_id=f.settlement_id and o.type=(case when f.type='estorno_uso_credito' then 'uso_credito' else 'pagamento' end)
           and o.id < f.id order by o.id desc limit 1) as reverses
      from integration_feed f where f.system=$1 and f.id > $2::bigint order by f.id limit 200`, [k.system, after]));
  const items = rows.map((r) => ({ cursor: String(r.id), type: r.type, customer_external_id: r.customer_external_id, amount_cents: Math.round(Number(r.amount) * 100), paid_at: r.paid_at, note: r.note,
    ...(['estorno', 'estorno_uso_credito'].includes(r.type) && r.reverses ? { reverses_cursor: String(r.reverses) } : {}) }));
  res.json({ items, next_cursor: items.length ? items.at(-1).cursor : after });
});
export { accountOf };
