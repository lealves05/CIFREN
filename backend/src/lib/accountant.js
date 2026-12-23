// Regras do contador que dependem do banco: receita por mês (de qualquer sistema LORLER), folha, obrigações do período e avisos.
import { today, round2, toCents, fromCents } from '../util.js';
import { addMonths, addDays, rbt12Of, simplesDas, payroll, obligationsFor, lateFine } from './tax.js';
import { notifyPerm } from './notify.js';

export const SYSTEM_LABEL = { orbi: 'ORBI', torven: 'TORVEN', rusten: 'RUSTEN', apolven: 'APOLVEN', anibi: 'ANIBI', mensalidade: 'Mensalidades', cifren: 'CIFREN' };
// receita de verdade: fora outras receitas (rendimentos, reembolsos) e o saldo/uso de crédito do RUSTEN (não é venda)
const REVENUE_WHERE = `t.kind='receber' and t.status <> 'cancelado' and coalesce(c.dre_group, p.dre_group, 'receita_bruta') = 'receita_bruta'
   and not (coalesce(t.source,'')='rusten' and (t.external_id like 'credito:%' or t.external_id like 'usocred:%'))`;

/** { mes: { total, manual, by_source, by_category } } — por competência (ou vencimento). */
export async function revenueByMonth(db, companyId, from, to) {
  const rows = await db.all(`select to_char(coalesce(t.competence_date, t.due_date),'YYYY-MM') as m, coalesce(t.source,'cifren') as source, t.category_id, sum(t.amount) as v
      from titles t left join categories c on c.id=t.category_id left join categories p on p.id=c.parent_id
      where t.company_id=$1 and ${REVENUE_WHERE} and coalesce(t.competence_date, t.due_date) >= ($2 || '-01')::date
        and coalesce(t.competence_date, t.due_date) < (($3 || '-01')::date + interval '1 month') group by 1,2,3`, [companyId, from, to]);
  const manual = await db.all('select month, revenue, payroll from tax_months where company_id=$1 and month between $2 and $3', [companyId, from, to]);
  const out = {};
  for (let m = from; m <= to; m = addMonths(m, 1)) out[m] = { launched: 0, total: 0, manual: false, payroll: null, by_source: {}, by_category: {} };
  for (const r of rows) {
    const o = out[r.m]; const v = Number(r.v); const s = SYSTEM_LABEL[r.source] ? r.source : 'cifren';
    o.launched = round2(o.launched + v); o.by_source[s] = round2((o.by_source[s] || 0) + v); o.by_category[r.category_id || ''] = round2((o.by_category[r.category_id || ''] || 0) + v);
  }
  for (const o of Object.values(out)) o.total = o.launched;
  for (const r of manual) { const o = out[r.month]; if (r.revenue != null) { o.total = Number(r.revenue); o.manual = true; } if (r.payroll != null) o.payroll = Number(r.payroll); }
  return out;
}

const SERVICE = new Set(['III', 'IV', 'V', 'R']);
/** Receita do mês separada por anexo (categorias mapeadas no perfil; o resto vai para o anexo principal). */
export function splitRevenue(profile, mo) {
  const main = profile.annex || 'III'; const out = {}; let left = toCents(mo.total);
  if (!mo.manual) for (const [cat, annex] of Object.entries(profile.splits || {})) {
    const v = toCents(mo.by_category[cat] || 0); if (v > 0 && annex !== main) { out[annex] = (out[annex] || 0) + v; left -= v; }
  }
  if (left > 0) out[main] = (out[main] || 0) + left;
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, fromCents(v)]));
}
const isGoods = (p) => ['I', 'II'].includes(p.annex) || Object.values(p.splits || {}).some((a) => ['I', 'II'].includes(a));
const isServices = (p) => !p.annex || SERVICE.has(p.annex) || Object.values(p.splits || {}).some((a) => SERVICE.has(a));

export async function loadProfile(db, companyId) {
  const p = await db.one('select * from tax_profiles where company_id=$1', [companyId]);
  return p ? { ...p, iss_pct: Number(p.iss_pct), icms_pct: Number(p.icms_pct), profit_pct: Number(p.profit_pct) } : null;
}

/** Conta completa de um mês. `rev` precisa cobrir os 12 meses anteriores. */
export function monthContext(profile, rev, month) {
  const y = Number(month.slice(0, 4)); const pay = payroll(profile.people, y);
  const monthlyPay = round2(pay.gross + pay.fgts); const mo = rev[month];
  const totals = Object.fromEntries(Object.entries(rev).map(([m, o]) => [m, o.total]));
  const { rbt12, sum12, months } = rbt12Of(totals, month, profile.opened_on);
  let payEst = 0; let payroll12 = 0;
  for (let i = 1; i <= Math.max(1, months); i++) { const o = rev[addMonths(month, -i)]; if (o?.payroll != null) payroll12 += o.payroll; else { payroll12 += monthlyPay; payEst++; } }
  payroll12 = round2(payroll12);
  const splits = splitRevenue(profile, mo);
  const das = simplesDas({ month, splits, rbt12, payroll12, sum12 });
  if (payEst && Object.keys(splits).includes('R')) das.warnings.push(`Folha de ${payEst} ${payEst === 1 ? 'mês' : 'meses'} estimada pelas pessoas de hoje. Informe a folha real em Regime tributário.`);
  const q0 = addMonths(month, -((Number(month.slice(5)) - 1) % 3)); let quarter = 0; for (let m = q0; m <= month; m = addMonths(m, 1)) quarter += rev[m]?.total || 0;
  const services = isServices(profile); const goods = isGoods(profile);
  const servicesRevenue = Object.entries(splits).reduce((a, [k, v]) => a + (SERVICE.has(k) ? v : 0), 0);
  return { regime: profile.regime, das, pay, revenue: mo.total, quarter: round2(quarter), issPct: profile.iss_pct, issDay: profile.iss_day, services, goods, servicesRevenue,
    annexIV: profile.regime === 'simples' && profile.annex === 'IV', rbt12, sum12, payroll12, pay_estimated: payEst, splits };
}

/** Cria e atualiza as obrigações do mês inicial até o atual. Guia já aprovada ou entregue nunca muda sozinha. */
export async function syncItems(db, companyId) {
  const p = await loadProfile(db, companyId); if (!p) return null;
  const cur = today().slice(0, 7); const from = p.start_month > addMonths(cur, -11) ? p.start_month : addMonths(cur, -11);
  const rev = await revenueByMonth(db, companyId, addMonths(from, -12), cur);
  for (let m = from; m <= cur; m = addMonths(m, 1)) {
    const items = obligationsFor(m, monthContext(p, rev, m));
    for (const i of items) {
      await db.query(`insert into tax_items (org_id, company_id, month, kind, type, title, hint, late, due_date, amount, memo, review)
          values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) on conflict (company_id, month, kind) where not manual do update
          set title=excluded.title, hint=excluded.hint, late=excluded.late, due_date=excluded.due_date, amount=excluded.amount, memo=excluded.memo, review=excluded.review, updated_at=now()
          where tax_items.title_id is null and tax_items.done_at is null`,
      [db.orgId, companyId, m, i.kind, i.type, i.title, i.hint, i.late, i.due_date, i.amount, i.memo ? JSON.stringify(i.memo) : null, i.review]);
    }
    await db.query('delete from tax_items where company_id=$1 and month=$2 and not manual and title_id is null and done_at is null and not (kind = any($3::text[]))', [companyId, m, items.map((i) => i.kind)]);
  }
  return p;
}

const ITEM_SQL = `select i.*, t.status as title_status, t.amount as title_amount, t.due_date as title_due, t.approval_status,
   (select max(s.paid_at) from settlements s where s.title_id=t.id and s.reversed_at is null) as paid_at from tax_items i left join titles t on t.id=i.title_id`;
export function shapeItem(i, day = today()) {
  const cur = i.month === day.slice(0, 7); const amount = i.title_amount != null ? Number(i.title_amount) : i.amount == null ? null : Number(i.amount);
  let status = 'aberta';
  if (i.title_status === 'pago') status = 'paga'; else if (i.title_id && i.title_status !== 'cancelado') status = 'aprovada'; else if (i.done_at) status = i.type === 'guia' ? 'paga' : 'entregue';
  else if (i.type === 'guia' && amount === 0) status = 'sem_valor';
  const open = status === 'aberta' || status === 'aprovada'; const days = Math.round((Date.parse(i.due_date) - Date.parse(day)) / 86400000);
  return { id: i.id, company_id: i.company_id, month: i.month, kind: i.kind, type: i.type, title: i.title, hint: i.hint, late: i.late, due_date: i.due_date, days, amount, memo: i.memo, review: i.review,
    manual: i.manual, estimate: cur && !i.title_id && !i.done_at && !i.manual, status, overdue: open && days < 0, title_id: i.title_status === 'cancelado' ? null : i.title_id, approval_status: i.approval_status || null,
    paid_at: i.paid_at || null, done_at: i.done_at, protocol: i.protocol, fine: open && days < 0 && amount > 0 ? lateFine(amount, -days) : 0 };
}
export const listItems = async (db, companyId, from, to) => (await db.all(`${ITEM_SQL} where i.company_id=$1 and i.due_date between $2 and $3 order by i.due_date, i.type, i.title`, [companyId, from, to])).map((i) => shapeItem(i));
export const getItem = async (db, id) => { const i = await db.one(`${ITEM_SQL} where i.id=$1`, [id]); return i ? shapeItem(i) : null; };

/** Avisos de 10, 3 e 1 dia, atraso, documentos vencendo e publicações novas do radar. */
export async function taxAlerts(db) {
  const day = today(); const profiles = await db.all('select p.company_id, c.name from tax_profiles p join companies c on c.id=p.company_id and c.active');
  const br = (d) => d.split('-').reverse().join('/');
  for (const p of profiles) {
    await syncItems(db, p.company_id);
    for (const i of await listItems(db, p.company_id, addDays(day, -30), addDays(day, 10))) {
      if (!['aberta', 'aprovada'].includes(i.status)) continue;
      const step = i.days < 0 ? 'atraso' : i.days <= 1 ? '1' : i.days <= 3 ? '3' : '10';
      await notifyPerm(db, 'contador.gerenciar', { companyId: p.company_id, kind: i.days < 0 ? 'vencido' : 'vencimento', title: i.days < 0 ? `${i.title}: passou do prazo` : `${i.title}: vence ${br(i.due_date)}`,
        body: `${p.name}. ${i.status === 'aprovada' ? 'Falta pagar.' : i.type === 'guia' ? 'Falta conferir e aprovar.' : 'Falta entregar.'}`, link: `/contador/guias?id=${i.id}`, dedupe: `contador:${i.id}:${step}` });
    }
    for (const d of await db.all('select id, name, expires_on from tax_papers where company_id=$1 and expires_on is not null and expires_on <= $2::date + 30', [p.company_id, day])) {
      await notifyPerm(db, 'contador.gerenciar', { companyId: p.company_id, kind: 'vencimento', title: d.expires_on < day ? `${d.name}: venceu em ${br(d.expires_on)}` : `${d.name}: vence ${br(d.expires_on)}`, body: p.name,
        link: '/contador/documentos', dedupe: `papel:${d.id}:${d.expires_on}:${d.expires_on < day ? 'venceu' : 'vence'}` });
    }
  }
  if (!profiles.length) return;
  const n = await db.one("select count(*)::int as n from law_updates l where l.created_at > now() - interval '1 day' and not exists (select 1 from law_reads r where r.law_id=l.id)");
  if (n.n) await notifyPerm(db, 'contador.gerenciar', { kind: 'radar', title: `Radar da lei: ${n.n} ${n.n === 1 ? 'publicação nova' : 'publicações novas'}`, body: 'Veja o que saiu no Diário Oficial.', link: '/contador/radar', dedupe: `radar:${day}` });
}

/** Resumo para o Cérebro (só leitura, soma das empresas). */
export async function taxIndicators(db) {
  const day = today(); const rows = (await db.all(`${ITEM_SQL} where i.due_date <= $1::date + 30`, [day])).map((i) => shapeItem(i, day)).filter((i) => ['aberta', 'aprovada'].includes(i.status));
  const s = (a) => round2(a.reduce((x, i) => x + (i.amount || 0), 0)); const late = rows.filter((i) => i.days < 0); const next = rows.filter((i) => i.days >= 0);
  return { companies: (await db.one('select count(*)::int as n from tax_profiles')).n, overdue_count: late.length, overdue: s(late), next_30d_count: next.length, next_30d: s(next),
    next_due: next.length ? { title: next.sort((a, b) => a.due_date.localeCompare(b.due_date))[0].title, due_date: next[0].due_date } : null };
}

/** Dados de imposto para o assistente: perfil e guias em aberto (sem nome nem salário das pessoas). */
export async function taxContext(db, scope) {
  const out = [];
  for (const p of await db.all('select p.company_id, p.regime, p.annex, c.name from tax_profiles p join companies c on c.id=p.company_id where c.active and ($1::uuid[] is null or c.id = any($1::uuid[]))', [scope])) {
    const items = await listItems(db, p.company_id, addDays(today(), -60), addDays(today(), 90));
    out.push({ empresa: p.name, regime: p.regime, anexo: p.annex, guias: items.map((i) => ({ nome: i.title, competencia: i.month, vence: i.due_date, valor: i.amount, situacao: i.overdue ? 'atrasada' : i.status, previa: i.estimate, conferir: i.review })) });
  }
  return out;
}
