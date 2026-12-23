// Contador: perfil fiscal, guias e obrigações, comparação de regimes, CNAE, radar da lei, documentos e demonstrativos.
// O CIFREN calcula, organiza e avisa. Não transmite declaração, não paga e não troca regime: quem decide é o dono, com o contador (CRC).
import { Router } from 'express';
import { z } from 'zod';
import { q, orgTx } from '../db.js';
import { HttpError, parse, notFound, uuidParam, isUuid, today, round2, toCents, fromCents } from '../util.js';
import { need, can, assertCompany, companyAllowed } from '../auth.js';
import { audit } from '../audit.js';
import { limitByKey } from '../security.js';
import { needsApproval, requestApproval } from '../lib/approvals.js';
import { BALANCE_SQL } from './cadastros.js';
import { dre } from '../lib/reports.js';
import { REGIMES, ANNEXES, SN_LIMIT, SN_SUBLIMIT, MEI_LIMIT, addMonths, addDays, compareRegimes, payroll } from '../lib/tax.js';
import { SYSTEM_LABEL, revenueByMonth, loadProfile, monthContext, syncItems, listItems, getItem } from '../lib/accountant.js';
import { refreshRadar, TOPICS } from '../lib/radar.js';

export const contador = Router();
const VIEW = need('contador.visualizar', 'contador.gerenciar'); const EDIT = need('contador.gerenciar');
contador.use(VIEW);
const actor = (req) => ({ id: req.user.id, name: req.user.name });
const opt = (max) => z.string().trim().max(max).optional().nullable().transform((v) => v || null);
const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'data inválida').refine((s) => !Number.isNaN(Date.parse(s)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s), 'data inválida');
const monthStr = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'mês inválido');
const money = z.coerce.number().finite().min(0).max(1e12).transform(round2);
const ANNEX = z.enum(['I', 'II', 'III', 'IV', 'V', 'R']);

/** Empresa da tela: a informada ou a única ativa que a pessoa enxerga. */
async function companyOf(req, db) {
  const id = String(req.query.company_id || req.body?.company_id || '');
  if (id) { if (!isUuid(id)) throw notFound('Empresa não encontrada.'); assertCompany(req, id); const c = await db.one('select id, name, document from companies where id=$1', [id]); if (!c) throw notFound('Empresa não encontrada.'); return c; }
  const list = (await db.all('select id, name, document from companies where active order by created_at')).filter((c) => companyAllowed(req, c.id));
  if (list.length !== 1) throw new HttpError(400, 'Escolha uma empresa para ver o Contador.', { code: 'COMPANY_REQUIRED' });
  return list[0];
}
const withCompany = (fn) => async (req, res) => { res.json(await orgTx(req.orgId, async (db) => fn(db, await companyOf(req, db), req))); };
const needProfile = (p) => { if (!p) throw new HttpError(409, 'Preencha primeiro o perfil da empresa.', { code: 'PROFILE_REQUIRED' }); return p; };

// ---------------- visão geral ----------------
contador.get('/', withCompany(async (db, c) => {
  const day = today(); const cur = day.slice(0, 7); const prev = addMonths(cur, -1); const p = await syncItems(db, c.id);
  if (!p) return { company: c, profile: null, regimes: REGIMES, annexes: ANNEXES };
  const rev = await revenueByMonth(db, c.id, addMonths(cur, -24), cur); const ctx = monthContext(p, rev, cur);
  const items = await listItems(db, c.id, addDays(day, -400), addDays(day, 400)); const open = items.filter((i) => ['aberta', 'aprovada'].includes(i.status));
  const late = open.filter((i) => i.overdue); const soon = open.filter((i) => !i.overdue && i.days <= 10);
  const papers = await db.all('select id, kind, name, expires_on from tax_papers where company_id=$1', [c.id]);
  const badPapers = papers.filter((x) => x.expires_on && x.expires_on <= addDays(day, 30));
  const news = (await db.one("select count(*)::int as n from law_updates l where l.published_on >= current_date - 30 and not exists (select 1 from law_reads r where r.law_id=l.id and r.company_id=$1)", [c.id])).n;
  const check = (await q("select checked_at, ok from law_checks where source='dou'")).rows[0] || null;
  const noCat = (await db.one("select count(*)::int as n from titles where company_id=$1 and category_id is null and status <> 'cancelado' and due_date >= $2::date - 60", [c.id, day])).n;
  const months12 = Array.from({ length: 12 }, (_, i) => addMonths(cur, i - 11));
  const missingRev = months12.slice(0, 11).filter((m) => (!p.opened_on || m >= p.opened_on.slice(0, 7)) && !rev[m].total).length;
  const st = (n, warn = false) => (n ? (warn ? 'warn' : 'danger') : 'ok'); const pl = (n, a, b) => `${n} ${n === 1 ? a : b}`;
  const tax = open.filter((i) => !['fgts', 'esocial', 'inss_ir'].includes(i.kind)); const folha = open.filter((i) => ['fgts', 'esocial', 'inss_ir'].includes(i.kind));
  const lateOf = (a) => a.filter((i) => i.overdue).length; const seg = (a) => (lateOf(a) ? 'danger' : a.some((i) => i.days <= 10) ? 'warn' : 'ok');
  const say = (a, none) => (lateOf(a) ? `${pl(lateOf(a), 'item passou', 'itens passaram')} do prazo` : a.length ? `Próximo prazo: ${a[0].title}, ${a[0].due_date.split('-').reverse().join('/')}` : none);
  const team = [
    { key: 'fiscal', name: 'Fiscal', role: 'Impostos e declarações', status: seg(tax), text: say(tax, 'Nada em aberto'), to: '/contador/guias' },
    { key: 'folha', name: 'Folha', role: 'Pró-labore, salários, INSS e FGTS', status: seg(folha), text: p.people.length ? say(folha, 'Nada em aberto') : 'Ninguém cadastrado na folha', to: '/contador/folha' },
    { key: 'contabil', name: 'Contábil', role: 'DRE, balanço e categorias', status: st(noCat, true), text: noCat ? `${pl(noCat, 'lançamento', 'lançamentos')} sem categoria` : 'Lançamentos com categoria', to: '/contador/demonstrativos' },
    { key: 'tributario', name: 'Tributário', role: 'Regime, anexo e limites', status: ctx.rbt12 > SN_SUBLIMIT && p.regime === 'simples' ? 'danger' : missingRev ? 'warn' : 'ok', text: missingRev ? `Falta a receita de ${pl(missingRev, 'mês', 'meses')}` : REGIMES[p.regime], to: '/contador/regime' },
    { key: 'societario', name: 'Societário', role: 'Certidões, alvarás e licenças', status: badPapers.some((x) => x.expires_on < day) ? 'danger' : badPapers.length || !papers.length ? 'warn' : 'ok', text: !papers.length ? 'Nenhum documento cadastrado' : badPapers.length ? `${pl(badPapers.length, 'documento vencido', 'documentos vencidos')} ou perto de vencer` : 'Documentos em dia', to: '/contador/documentos' },
    { key: 'legislacao', name: 'Legislação', role: 'Diário Oficial todo dia', status: check && !check.ok ? 'danger' : news ? 'warn' : check ? 'ok' : 'off', text: check && !check.ok ? 'A última consulta falhou' : news ? pl(news, 'publicação para ver', 'publicações para ver') : check ? 'Tudo lido' : 'Ainda não consultou', to: '/contador/radar' },
  ];
  const paidYear = items.filter((i) => i.status === 'paga' && i.type === 'guia' && String(i.paid_at || i.done_at || '').slice(0, 4) === day.slice(0, 4));
  return { company: c, profile: p, regime_label: REGIMES[p.regime], today: day, late, soon, next: open.filter((i) => !i.overdue).slice(0, 6), open_total: round2(open.filter((i) => i.days <= 30).reduce((a, i) => a + (i.amount || 0), 0)),
    fine_total: round2(late.reduce((a, i) => a + i.fine, 0)), team, papers_warning: badPapers,
    revenue: { current: rev[cur].total, previous: rev[prev].total, rbt12: round2(months12.reduce((a, m) => a + rev[m].total, 0)), limit: p.regime === 'mei' ? MEI_LIMIT : p.regime === 'simples' ? SN_LIMIT : null, year: round2(months12.filter((m) => m.startsWith(day.slice(0, 4))).reduce((a, m) => a + rev[m].total, 0)),
      months: months12.map((m) => ({ month: m, total: rev[m].total, manual: rev[m].manual })), by_source: Object.entries(months12.reduce((a, m) => { for (const [k, v] of Object.entries(rev[m].by_source)) a[k] = round2((a[k] || 0) + v); return a; }, {})).map(([k, v]) => ({ source: k, label: SYSTEM_LABEL[k], total: v })).sort((a, b) => b.total - a.total) },
    fator_r: p.annex === 'R' ? { value: ctx.das.fator_r, ok: ctx.das.fator_r >= 0.28, payroll12: ctx.payroll12, estimated: ctx.pay_estimated } : null,
    effective: ctx.das.lines[0]?.effective ?? null, taxes_paid_year: round2(paidYear.reduce((a, i) => a + (i.amount || 0), 0)), radar: { news, check } };
}));

// ---------------- perfil ----------------
contador.get('/profile', withCompany(async (db, c) => ({ company: c, profile: await loadProfile(db, c.id), regimes: REGIMES, annexes: ANNEXES,
  categories: await db.all("select c.id, coalesce(p.name || ' › ','') || c.name as name from categories c left join categories p on p.id=c.parent_id where c.type='receita' and c.active and coalesce(c.dre_group,p.dre_group,'receita_bruta')='receita_bruta' order by 2") })));
const profileSchema = z.object({
  regime: z.enum(Object.keys(REGIMES)), annex: ANNEX.optional().nullable(), splits: z.record(z.string().uuid(), ANNEX).default({}),
  cnae: opt(12), cnae_desc: opt(300), cnaes: z.array(z.object({ code: z.string().max(12), desc: z.string().max(300) })).max(100).default([]), city: opt(80), uf: opt(2),
  iss_pct: z.coerce.number().min(0).max(10).default(5), iss_day: z.coerce.number().int().min(1).max(28).optional().nullable(), icms_pct: z.coerce.number().min(0).max(40).default(0), profit_pct: z.coerce.number().min(0).max(100).default(30),
  opened_on: dateStr.optional().nullable().or(z.literal('').transform(() => null)),
  people: z.array(z.object({ name: z.string().trim().min(1, 'informe o nome').max(80), kind: z.enum(['socio', 'clt']), gross: money })).max(300).default([]),
  accountant: z.object({ name: z.string().trim().max(120), crc: z.string().trim().max(30).optional().default(''), email: z.string().trim().max(160).optional().default('') }).optional().nullable(),
}).refine((d) => d.regime !== 'simples' || d.annex, { message: 'escolha o anexo da atividade', path: ['annex'] });
contador.put('/profile', EDIT, async (req, res) => {
  const d = parse(profileSchema, req.body);
  res.json(await orgTx(req.orgId, async (db) => {
    const c = await companyOf(req, db); const old = await loadProfile(db, c.id);
    await db.query(`insert into tax_profiles (company_id, org_id, regime, annex, splits, cnae, cnae_desc, cnaes, city, uf, iss_pct, iss_day, icms_pct, profit_pct, opened_on, people, accountant, start_month)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) on conflict (company_id) do update set regime=$3, annex=$4, splits=$5, cnae=$6, cnae_desc=$7, cnaes=$8, city=$9, uf=$10, iss_pct=$11, iss_day=$12,
         icms_pct=$13, profit_pct=$14, opened_on=$15, people=$16, accountant=$17, updated_at=now()`,
    [c.id, req.orgId, d.regime, d.annex || null, JSON.stringify(d.splits), d.cnae, d.cnae_desc, JSON.stringify(d.cnaes), d.city, d.uf?.toUpperCase() || null, d.iss_pct, d.iss_day || null, d.icms_pct, d.profit_pct, d.opened_on || null,
      JSON.stringify(d.people), d.accountant?.name ? JSON.stringify(d.accountant) : null, addMonths(today().slice(0, 7), -1)]);
    await audit(db, { actor: actor(req), req, action: old ? 'contador.perfil_alterado' : 'contador.perfil_criado', entity: 'company', entityId: c.id, summary: `${c.name}: ${REGIMES[d.regime]}${d.annex ? `, ${ANNEXES[d.annex]}` : ''}`, data: { antes: old && { regime: old.regime, annex: old.annex }, depois: { regime: d.regime, annex: d.annex, pessoas: d.people.length } } });
    await syncItems(db, c.id); return { ok: true };
  }));
});

// ---------------- meses: receita e folha ----------------
contador.get('/months', withCompany(async (db, c) => {
  const cur = today().slice(0, 7); const rev = await revenueByMonth(db, c.id, addMonths(cur, -12), cur);
  return { items: Object.entries(rev).map(([month, o]) => ({ month, launched: o.launched, revenue: o.total, manual: o.manual, payroll: o.payroll, by_source: Object.entries(o.by_source).map(([k, v]) => ({ label: SYSTEM_LABEL[k], total: v })) })).reverse() };
}));
contador.put('/months/:month', EDIT, async (req, res) => {
  const month = parse(monthStr, req.params.month); const d = parse(z.object({ revenue: money.nullable().optional(), payroll: money.nullable().optional() }), req.body);
  if (month > today().slice(0, 7)) throw new HttpError(400, 'Este mês ainda não chegou.');
  await orgTx(req.orgId, async (db) => {
    const c = await companyOf(req, db); needProfile(await loadProfile(db, c.id));
    await db.query('insert into tax_months (company_id, org_id, month, revenue, payroll) values ($1,$2,$3,$4,$5) on conflict (company_id, month) do update set revenue=$4, payroll=$5, updated_at=now()', [c.id, req.orgId, month, d.revenue ?? null, d.payroll ?? null]);
    await audit(db, { actor: actor(req), req, action: 'contador.mes_informado', entity: 'company', entityId: c.id, summary: `${c.name}, ${month}`, data: d }); await syncItems(db, c.id);
  });
  res.json({ ok: true });
});

// ---------------- guias e obrigações ----------------
contador.get('/items', withCompany(async (db, c, req) => {
  const p = needProfile(await syncItems(db, c.id)); const day = today();
  const from = req.query.from ? parse(dateStr, req.query.from) : addDays(day, -60); const to = req.query.to ? parse(dateStr, req.query.to) : addDays(day, 60);
  const items = await listItems(db, c.id, from, to); if (req.query.id && isUuid(req.query.id) && !items.some((i) => i.id === req.query.id)) { const x = await getItem(db, req.query.id); if (x?.company_id === c.id) items.unshift(x); }
  return { items, regime: p.regime, can_edit: can(req, 'contador.gerenciar') };
}));
async function openItem(db, req, lock = true) {
  const id = uuidParam(req.params.id); if (lock) await db.one('select 1 from tax_items where id=$1 for update', [id]);
  const i = await getItem(db, id); if (!i || !companyAllowed(req, i.company_id)) throw notFound('Guia não encontrada.'); return i;
}
contador.post('/items', EDIT, async (req, res) => {
  const d = parse(z.object({ title: z.string().trim().min(2, 'informe o nome').max(160), due_date: dateStr, amount: money.optional().nullable(), type: z.enum(['guia', 'declaracao']).default('guia'), hint: opt(200) }), req.body);
  res.status(201).json(await orgTx(req.orgId, async (db) => {
    const c = await companyOf(req, db); needProfile(await loadProfile(db, c.id));
    const r = await db.one(`insert into tax_items (org_id, company_id, month, kind, type, title, hint, due_date, amount, manual) values ($1,$2,$3,'avulsa',$4,$5,$6,$7,$8,true) returning id`, [req.orgId, c.id, d.due_date.slice(0, 7), d.type, d.title, d.hint, d.due_date, d.amount ?? null]);
    await audit(db, { actor: actor(req), req, action: 'contador.guia_criada', entity: 'tax_item', entityId: r.id, summary: d.title }); return r;
  }));
});
/** Aprovar: o valor conferido vira uma conta a pagar (com a alçada de aprovação de sempre). O CIFREN não paga sozinho. */
contador.post('/items/:id/approve', EDIT, need('financeiro.titulos.criar'), async (req, res) => {
  const d = parse(z.object({ amount: money.refine((v) => v > 0, 'informe o valor da guia'), due_date: dateStr.optional(), document_number: opt(60) }), req.body);
  res.json(await orgTx(req.orgId, async (db) => {
    const i = await openItem(db, req);
    if (i.type !== 'guia') throw new HttpError(409, 'Declaração não vira conta a pagar. Marque como entregue.');
    if (i.status !== 'aberta' && i.status !== 'sem_valor') throw new HttpError(409, 'Esta guia já foi aprovada ou paga.');
    const cat = await db.one(`select id from categories where type='despesa' and active and name = any($1::text[]) order by array_position($1::text[], name) limit 1`,
      [i.kind.startsWith('das') ? ['Simples Nacional (DAS)', 'Impostos e taxas'] : ['fgts', 'inss_ir', 'gps'].includes(i.kind) ? ['Encargos', 'Pessoal'] : ['Outros impostos', 'Impostos e taxas']]);
    const approval = await needsApproval(db, 'title', i.company_id, d.amount); const due = d.due_date || i.due_date; const [y, m] = i.month.split('-');
    const t = await db.one(`insert into titles (org_id, company_id, kind, description, category_id, document_number, competence_date, due_date, amount, source, external_id, approval_status, created_by, notes)
        values ($1,$2,'pagar',$3,$4,$5,$6,$7,$8,'contador',$9,$10,$11,'Guia aprovada no Contador') returning id`,
    [req.orgId, i.company_id, `${i.title} ${m}/${y}`.slice(0, 200), cat?.id || null, d.document_number, `${i.month}-01`, due, d.amount, `${i.id}:${Date.now()}`, approval ? 'pendente' : null, req.user.id]);
    if (approval) await requestApproval(db, req, { entity: 'title', entityId: t.id, companyId: i.company_id, amount: d.amount, summary: `${i.title} ${m}/${y}` });
    await db.query('update tax_items set title_id=$2, done_at=null, updated_at=now() where id=$1', [i.id, t.id]);
    await audit(db, { actor: actor(req), req, action: 'contador.guia_aprovada', entity: 'tax_item', entityId: i.id, summary: `${i.title} ${m}/${y}: R$ ${d.amount.toFixed(2)}`, data: { calculado: i.amount, aprovado: d.amount, title_id: t.id } });
    return { ok: true, title_id: t.id, approval_status: approval ? 'pendente' : null };
  }));
});
contador.post('/items/:id/done', EDIT, async (req, res) => {
  const d = parse(z.object({ protocol: opt(120) }), req.body);
  await orgTx(req.orgId, async (db) => {
    const i = await openItem(db, req); if (i.status === 'aprovada') throw new HttpError(409, 'Esta guia está no contas a pagar. Dê a baixa por lá.'); if (['paga', 'entregue'].includes(i.status)) throw new HttpError(409, 'Já estava concluída.');
    await db.query('update tax_items set done_at=now(), protocol=$2, updated_at=now() where id=$1', [i.id, d.protocol]);
    await audit(db, { actor: actor(req), req, action: 'contador.entregue', entity: 'tax_item', entityId: i.id, summary: `${i.title} ${i.month}`, data: d });
  });
  res.json({ ok: true });
});
contador.post('/items/:id/reopen', EDIT, async (req, res) => {
  await orgTx(req.orgId, async (db) => {
    const i = await openItem(db, req); if (i.title_id) throw new HttpError(409, 'Cancele primeiro a conta a pagar desta guia.');
    await db.query('update tax_items set done_at=null, protocol=null, title_id=null, updated_at=now() where id=$1', [i.id]); await syncItems(db, i.company_id);
    await audit(db, { actor: actor(req), req, action: 'contador.reaberta', entity: 'tax_item', entityId: i.id, summary: `${i.title} ${i.month}` });
  });
  res.json({ ok: true });
});
contador.delete('/items/:id', EDIT, async (req, res) => {
  await orgTx(req.orgId, async (db) => { const i = await openItem(db, req); if (!i.manual || i.title_id) throw new HttpError(409, 'Só dá para apagar guia avulsa que ainda não foi aprovada.'); await db.query('delete from tax_items where id=$1', [i.id]);
    await audit(db, { actor: actor(req), req, action: 'contador.guia_apagada', entity: 'tax_item', entityId: i.id, summary: i.title }); });
  res.json({ ok: true });
});

// ---------------- regimes e folha ----------------
contador.get('/regimes', withCompany(async (db, c, req) => {
  const p = needProfile(await loadProfile(db, c.id)); const cur = today().slice(0, 7); const rev = await revenueByMonth(db, c.id, addMonths(cur, -24), cur); const ctx = monthContext(p, rev, cur);
  const num = (v, def) => { const n = Number(v); return v !== undefined && v !== '' && Number.isFinite(n) && n >= 0 && n < 1e12 ? n : def; };
  const o = p.people.filter((x) => x.kind === 'socio').reduce((a, x) => a + Number(x.gross), 0) * 12; const s = p.people.filter((x) => x.kind === 'clt').reduce((a, x) => a + Number(x.gross), 0) * 12;
  const inp = { revenue: num(req.query.revenue, ctx.rbt12), owners12: num(req.query.owners, o), salaries12: num(req.query.salaries, s), profitPct: Math.min(100, num(req.query.profit, p.profit_pct)) };
  const out = inp.revenue > 0 ? compareRegimes({ ...inp, annex: p.annex, issPct: p.iss_pct, icmsPct: p.icms_pct, goods: ['I', 'II'].includes(p.annex) }) : null;
  return { regime: p.regime, annex: p.annex, input: inp, comparison: out, rbt12: ctx.rbt12, fator_r: ctx.das.fator_r, payroll12: ctx.payroll12, pay_estimated: ctx.pay_estimated, das: ctx.das, limits: { simples: SN_LIMIT, sublimite: SN_SUBLIMIT, mei: MEI_LIMIT } };
}));
contador.get('/payroll', withCompany(async (db, c) => { const p = needProfile(await loadProfile(db, c.id)); return { ...payroll(p.people, Number(today().slice(0, 4))), regime: p.regime }; }));

// ---------------- CNAE (IBGE) e CNPJ (cadastro público) ----------------
const cache = new Map(); // CNAE muda raramente: 24 h em memória
async function getJson(url, ttl = 86400000) {
  const hit = cache.get(url); if (hit && Date.now() - hit.at < ttl) return hit.v;
  let r; try { r = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { accept: 'application/json', 'user-agent': 'CIFREN/1.0 (+https://cifren.lorler.com.br)' } }); } catch { throw new HttpError(502, 'A fonte oficial não respondeu agora. Tente de novo em instantes.', { code: 'SOURCE_DOWN' }); }
  if (r.status === 404) return null; if (!r.ok) throw new HttpError(502, 'A fonte oficial não respondeu agora. Tente de novo em instantes.', { code: 'SOURCE_DOWN' });
  const v = await r.json().catch(() => null); if (cache.size > 300) cache.clear(); cache.set(url, { at: Date.now(), v }); return v;
}
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const fmtCnae = (s) => String(s).replace(/^(\d{4})(\d)(\d{2})$/, '$1-$2/$3');
const IBGE = 'https://servicodados.ibge.gov.br/api/v2/cnae/subclasses';
/** Sugestão de anexo pela seção do CNAE. É ponto de partida: o anexo certo depende da LC 123, art. 18, e vai para conferência. */
export function suggestAnnex(code, section) {
  const d = String(code).replace(/\D/g, ''); const two = Number(d.slice(0, 2));
  if (['G'].includes(section)) return two === 45 && /^4520/.test(d) ? 'III' : 'I'; if (section === 'C') return 'II'; if (section === 'I' && two === 56) return 'I';
  if (/^(4120|42|431|433|439|8011|8111|8121|8122|8129|8130|6911)/.test(d)) return 'IV'; if (/^(62|63|69|70|71|72|73|74|75|82)/.test(d)) return /^692/.test(d) ? 'III' : 'R'; return 'III';
}
export function searchCnae(all, term) {
  const digits = term.replace(/\D/g, ''); const words = norm(term).split(/\s+/).filter((w) => w.length > 1);
  return all.map((x) => {
    const id = String(x.id); if (digits.length >= 2 && !/[a-z]/i.test(term)) return id.startsWith(digits) ? { x, s: 100 } : null;
    const d = norm(x.descricao); const acts = (x.atividades || []).map(norm); let s = 0;
    for (const w of words) { const stem = w.length > 5 ? w.slice(0, -2) : w; if (d.includes(stem)) s += 5; else if (acts.some((a) => a.includes(stem))) s += 2; else return null; }
    return { x, s: s + (acts.some((a) => words.every((w) => a.includes(w.length > 5 ? w.slice(0, -2) : w))) ? 3 : 0) };
  }).filter(Boolean).sort((a, b) => b.s - a.s).slice(0, 25).map(({ x }) => {
    const sec = x.classe?.grupo?.divisao?.secao; const hit = (x.atividades || []).find((a) => words.length && words.every((w) => norm(a).includes(w.length > 5 ? w.slice(0, -2) : w)));
    return { code: fmtCnae(x.id), desc: x.descricao, section: sec ? `${sec.id}: ${sec.descricao}` : null, match: hit || null, annex: suggestAnnex(x.id, sec?.id) };
  });
}
contador.get('/cnae', async (req, res) => {
  const term = String(req.query.q || '').trim().slice(0, 80); if (term.length < 2) return res.json({ items: [] });
  await limitByKey('cnae', req.user.id, 60, 60, res);
  const all = await getJson(IBGE); res.json({ items: searchCnae(Array.isArray(all) ? all : [], term), annexes: ANNEXES, source: 'IBGE, CNAE Subclasses' });
});
contador.get('/cnpj/:doc', EDIT, async (req, res) => {
  const doc = String(req.params.doc).toUpperCase().replace(/[^A-Z0-9]/g, ''); if (!/^[A-Z0-9]{12}\d{2}$/.test(doc)) throw new HttpError(400, 'CNPJ inválido.');
  await limitByKey('cnpj', req.user.id, 10, 60, res);
  const x = await getJson(`https://brasilapi.com.br/api/cnpj/v1/${doc}`, 3600000); if (!x) throw notFound('CNPJ não encontrado no cadastro público.');
  const code = fmtCnae(String(x.cnae_fiscal || '').padStart(7, '0'));
  res.json({ name: x.razao_social, trade_name: x.nome_fantasia || null, opened_on: x.data_inicio_atividade || null, city: x.municipio || null, uf: x.uf || null, situation: x.descricao_situacao_cadastral || null,
    regime: x.opcao_pelo_mei ? 'mei' : x.opcao_pelo_simples ? 'simples' : null, cnae: code, cnae_desc: x.cnae_fiscal_descricao || null, annex: suggestAnnex(code, { 4: 'G' }[code[0]] && /^4[5-7]/.test(code) ? 'G' : /^[1-3]/.test(code) ? 'C' : /^56/.test(code) ? 'I' : ''),
    cnaes: (x.cnaes_secundarios || []).filter((c) => c.codigo).map((c) => ({ code: fmtCnae(String(c.codigo).padStart(7, '0')), desc: c.descricao })), source: 'Dados abertos da Receita Federal, via BrasilAPI (podem ter até um mês)' });
});

// ---------------- radar ----------------
contador.get('/radar', async (req, res) => {
  const topic = TOPICS.some((t) => t.key === req.query.topic) ? req.query.topic : null;
  const items = await orgTx(req.orgId, async (db) => db.all(`select l.id, l.title, l.organ, l.act, l.published_on, l.url, l.excerpt, l.topics, r.status, r.user_name, r.at as read_at from law_updates l left join law_reads r on r.law_id=l.id and r.company_id=$3
      where ($1::text is null or $1 = any(l.topics)) and ($2::boolean is false or r.status is null) order by l.published_on desc, l.created_at desc limit 100`, [topic, req.query.pending === '1', (await companyOf(req, db)).id]));
  res.json({ items, topics: TOPICS.map(({ key, label }) => ({ key, label })), check: (await q("select checked_at, ok, message, found from law_checks where source='dou'")).rows[0] || null });
});
contador.post('/radar/refresh', EDIT, async (req, res) => { await limitByKey('radar', req.orgId, 3, 3600, res); res.json(await refreshRadar({ force: true })); });
contador.post('/radar/:id', EDIT, async (req, res) => {
  const id = uuidParam(req.params.id); const d = parse(z.object({ status: z.enum(['ciente', 'nao_se_aplica', 'contador']).nullable() }), req.body);
  await orgTx(req.orgId, async (db) => {
    const c = await companyOf(req, db); const l = await db.one('select title from law_updates where id=$1', [id]); if (!l) throw notFound();
    if (!d.status) await db.query('delete from law_reads where law_id=$1 and company_id=$2', [id, c.id]);
    else await db.query('insert into law_reads (org_id, company_id, law_id, status, user_name) values ($1,$5,$2,$3,$4) on conflict (company_id, law_id) do update set status=$3, user_name=$4, at=now()', [req.orgId, id, d.status, req.user.name, c.id]);
    await audit(db, { actor: actor(req), req, action: 'contador.radar', entity: 'law', entityId: id, summary: l.title, data: { ...d, company_id: c.id } });
  });
  res.json({ ok: true });
});

// ---------------- certidões, alvarás e licenças ----------------
const paperSchema = z.object({ kind: z.enum(['cnd_federal', 'cnd_estadual', 'cnd_municipal', 'crf_fgts', 'cndt', 'alvara', 'avcb', 'licenca_sanitaria', 'licenca_ambiental', 'certificado_digital', 'procuracao', 'outro']), name: z.string().trim().min(1, 'informe o nome').max(120), number: opt(80), expires_on: dateStr.optional().nullable().or(z.literal('').transform(() => null)), notes: opt(500) });
contador.get('/papers', withCompany(async (db, c) => ({ items: await db.all('select id, kind, name, number, expires_on, notes from tax_papers where company_id=$1 order by expires_on nulls last, name', [c.id]) })));
contador.post('/papers', EDIT, async (req, res) => {
  const d = parse(paperSchema, req.body);
  res.status(201).json(await orgTx(req.orgId, async (db) => { const c = await companyOf(req, db); const r = await db.one('insert into tax_papers (org_id, company_id, kind, name, number, expires_on, notes) values ($1,$2,$3,$4,$5,$6,$7) returning id', [req.orgId, c.id, d.kind, d.name, d.number, d.expires_on || null, d.notes]);
    await audit(db, { actor: actor(req), req, action: 'contador.documento_criado', entity: 'tax_paper', entityId: r.id, summary: d.name }); return r; }));
});
async function paper(db, req) { const p = await db.one('select * from tax_papers where id=$1', [uuidParam(req.params.id)]); if (!p || !companyAllowed(req, p.company_id)) throw notFound('Documento não encontrado.'); return p; }
contador.put('/papers/:id', EDIT, async (req, res) => {
  const d = parse(paperSchema, req.body);
  await orgTx(req.orgId, async (db) => { const p = await paper(db, req); await db.query('update tax_papers set kind=$2, name=$3, number=$4, expires_on=$5, notes=$6, updated_at=now() where id=$1', [p.id, d.kind, d.name, d.number, d.expires_on || null, d.notes]); await audit(db, { actor: actor(req), req, action: 'contador.documento_alterado', entity: 'tax_paper', entityId: p.id, summary: d.name }); });
  res.json({ ok: true });
});
contador.delete('/papers/:id', EDIT, async (req, res) => {
  await orgTx(req.orgId, async (db) => { const p = await paper(db, req); await db.query('delete from tax_papers where id=$1', [p.id]); await audit(db, { actor: actor(req), req, action: 'contador.documento_apagado', entity: 'tax_paper', entityId: p.id, summary: p.name }); }); res.json({ ok: true });
});

// ---------------- demonstrativos ----------------
contador.get('/statements', need('relatorios.dre', 'relatorios.visualizar'), withCompany(async (db, c, req) => {
  const day = today(); const year = Math.min(2100, Math.max(2015, Number(req.query.year) || Number(day.slice(0, 4)))); const at = year === Number(day.slice(0, 4)) ? day : year < Number(day.slice(0, 4)) ? `${year}-12-31` : day;
  // balanço gerencial na data: caixa e bancos, a receber e a pagar pelo que já existia (competência até a data) menos o que foi baixado até ela
  const CASH = '(s.amount + s.interest + s.fine - s.discount)';
  const cash = await db.all(`select a.name, a.type, round(${BALANCE_SQL} - coalesce((select sum(case when t.kind='receber' then 1 else -1 end * ${CASH}) from settlements s join titles t on t.id=s.title_id where s.account_id=a.id and s.reversed_at is null and s.paid_at > $2),0),2) as v
      from bank_accounts a where a.company_id=$1 and a.active order by a.name`, [c.id, at]);
  const open = async (kind) => db.all(`select coalesce(c.name, 'Sem categoria') as name, round(sum(t.amount - coalesce((select sum(s.amount) from settlements s where s.title_id=t.id and s.reversed_at is null and s.paid_at <= $3),0)),2) as v
      from titles t left join categories c on c.id=t.category_id where t.company_id=$1 and t.kind=$2 and t.status <> 'cancelado' and coalesce(t.competence_date, t.due_date) <= $3
        and not (coalesce(t.source,'')='rusten' and t.external_id like 'credito:%') group by 1 having sum(t.amount - coalesce((select sum(s.amount) from settlements s where s.title_id=t.id and s.reversed_at is null and s.paid_at <= $3),0)) <> 0 order by 2 desc`, [c.id, kind, at]);
  const [rec, pay] = [await open('receber'), await open('pagar')]; const sum = (a) => fromCents(a.reduce((x, r) => x + toCents(r.v), 0)); const line = (r) => ({ name: r.name, value: Number(r.v) });
  const assets = [{ name: 'Caixa e bancos', value: sum(cash), items: cash.map(line) }, { name: 'Contas a receber', value: sum(rec), items: rec.map(line) }];
  const total = round2(sum(cash) + sum(rec)); const liab = sum(pay); const p = await loadProfile(db, c.id);
  const rev = await revenueByMonth(db, c.id, `${year}-01`, `${year}-12`);
  const d = await dre(db, { year, basis: 'competencia', scope: [c.id] }); const row = (k) => d.rows.find((r) => r.key === k) || { values: Array(12).fill(0), total: 0 };
  const taxes = (await listItems(db, c.id, `${year}-01-01`, `${year}-12-31`)).filter((i) => i.type === 'guia' && ['paga', 'aprovada'].includes(i.status));
  return { company: c, year, at, accountant: p?.accountant || null, balance: { assets, assets_total: total, liabilities: [{ name: 'Contas a pagar', value: liab, items: pay.map(line) }], liabilities_total: liab, equity: round2(total - liab) },
    revenue: { months: Object.entries(rev).map(([m, o]) => ({ month: m, total: o.total, manual: o.manual })), total: round2(Object.values(rev).reduce((a, o) => a + o.total, 0)) },
    results: d.months.map((m, i) => ({ month: m, revenue: row('receita_bruta').values[i], taxes: row('deducoes').values[i], costs: round2(row('custos').values[i] + row('despesas_operacionais').values[i] + row('despesas_financeiras').values[i]), result: row('resultado_liquido').values[i] })), dre_total: { revenue: row('receita_bruta').total, result: row('resultado_liquido').total },
    taxes: { items: taxes, total: round2(taxes.reduce((a, i) => a + (i.amount || 0), 0)) },
    premises: ['Demonstrativos gerenciais, feitos com o que está lançado no CIFREN.', 'Não entram bens (máquinas, veículos), estoque, depreciação e empréstimos que não foram lançados.', 'Balanço e DRE com valor legal precisam da escrituração e da assinatura de um contador com CRC ativo.'] };
}));

// ---------------- fontes ----------------
contador.get('/sources', async (req, res) => {
  const dou = (await q("select checked_at, ok, message, found from law_checks where source='dou'")).rows[0] || null;
  const keys = (await q('select system, max(last_used_at) as last_used_at from integration_keys where org_id=$1 and revoked_at is null and ($2::uuid[] is null or company_id is null or company_id = any($2::uuid[])) group by system', [req.orgId, req.companyScope])).rows;
  const sys = ['orbi', 'torven', 'rusten', 'apolven', 'anibi'].map((s) => { const k = keys.find((x) => x.system === s); return { key: s, name: SYSTEM_LABEL[s], status: k ? 'ligada' : 'desligada', last_at: k?.last_used_at || null }; });
  res.json({ public: [
    { key: 'dou', name: 'Diário Oficial da União', what: 'Leis, resoluções e portarias sobre imposto e folha', status: !dou ? 'aguardando' : dou.ok ? 'ligada' : 'falhou', last_at: dou?.checked_at || null, message: dou?.message || null },
    { key: 'ibge', name: 'IBGE', what: 'Lista oficial de CNAE', status: 'consulta' }, { key: 'cnpj', name: 'Cadastro público de CNPJ', what: 'Dados abertos da Receita, consultados quando você pede', status: 'consulta' }],
  systems: sys, authorized: [
    { key: 'integra', name: 'Integra Contador (Receita e Serpro)', what: 'Buscar e gerar DAS, situação fiscal e declarações', needs: 'Contrato com o Serpro e certificado e-CNPJ' },
    { key: 'nfse', name: 'NFS-e Nacional', what: 'Buscar e emitir nota de serviço', needs: 'Certificado digital A1 da empresa' }, { key: 'sieg', name: 'Cofre SIEG', what: 'Buscar notas emitidas contra o seu CNPJ', needs: 'Conta no SIEG e a chave da API' },
    { key: 'esocial', name: 'eSocial e FGTS Digital', what: 'Fechar a folha e emitir as guias', needs: 'Certificado digital A1 ou procuração' }, { key: 'boleto', name: 'Boleto e Pix', what: 'Emitir cobrança e dar baixa sozinho', needs: 'Conta no banco ou no meio de pagamento com API' }] });
});
