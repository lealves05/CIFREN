// Motor de cálculo do contador (funções puras, sem banco). Todo valor em reais; contas internas em centavos.
// Cada tabela traz o ano de vigência: quando o ano pedido ainda não tem tabela publicada aqui, o resultado sai com `review: true`
// ("conferir") em vez de fingir certeza.
import { toCents, fromCents, round2 } from '../util.js';

// ---------------- Simples Nacional: LC 123/2006, anexos I a V (LC 155/2016) ----------------
const LIM = [180000, 360000, 720000, 1800000, 3600000, 4800000];
const SN = {
  I: [[4, 0], [7.3, 5940], [9.5, 13860], [10.7, 22500], [14.3, 87300], [19, 378000]],
  II: [[4.5, 0], [7.8, 5940], [10, 13860], [11.2, 22500], [14.7, 85500], [30, 720000]],
  III: [[6, 0], [11.2, 9360], [13.5, 17640], [16, 35640], [21, 125640], [33, 648000]],
  IV: [[4.5, 0], [9, 8100], [10.2, 12420], [14, 39780], [22, 183780], [33, 828000]],
  V: [[15.5, 0], [18, 4500], [19.5, 9900], [20.5, 17100], [23, 62100], [30.5, 540000]],
};
export const ANNEXES = { I: 'Anexo I (comércio)', II: 'Anexo II (indústria)', III: 'Anexo III (serviços)', IV: 'Anexo IV (obras, limpeza, vigilância)', V: 'Anexo V (serviços)', R: 'Anexo III ou V, pelo fator R' };
export const SN_LIMIT = 4800000; export const SN_SUBLIMIT = 3600000; export const MEI_LIMIT = 81000;

/** Anexo efetivo: atividades sujeitas ao fator R usam o III com folha ≥ 28% da receita, senão o V. */
export const effectiveAnnex = (annex, fatorR) => (annex === 'R' ? (fatorR != null && fatorR >= 0.28 ? 'III' : 'V') : annex);

export function simplesRate(annex, rbt12) {
  const i = Math.max(0, LIM.findIndex((l) => rbt12 <= l));
  const over = rbt12 > SN_LIMIT; const k = over ? 5 : i;
  const [nom, ded] = SN[annex][k];
  const eff = rbt12 > 0 ? (rbt12 * (nom / 100) - ded) / rbt12 : nom / 100;
  return { bracket: k + 1, nominal: nom, deduct: ded, effective: eff, over };
}

/**
 * DAS do mês. splits = { anexo: receita }. rbt12 = receita dos 12 meses anteriores ao mês.
 * Empresa com menos de 12 meses: rbt12 proporcional (média × 12), calculado por quem chama (rbt12Of).
 */
export function simplesDas({ month, splits, rbt12, payroll12 = 0, sum12 = rbt12 }) {
  const fatorR = sum12 > 0 ? payroll12 / sum12 : null;
  let total = 0; const lines = [];
  for (const [annex, rev] of Object.entries(splits)) {
    if (!(rev > 0)) continue;
    const eff = effectiveAnnex(annex, fatorR); const r = simplesRate(eff, rbt12);
    const v = Math.round(toCents(rev) * r.effective); total += v;
    lines.push({ annex: eff, from_r: annex === 'R', revenue: round2(rev), ...r, amount: fromCents(v) });
  }
  const y = Number(String(month).slice(0, 4));
  // Res. CGSN 190 e 196/2026: a partir de 2027 mudam a repartição e a 6ª faixa; acima do sublimite o ISS/ICMS sai do DAS.
  const warnings = [];
  if (rbt12 > SN_SUBLIMIT) warnings.push('Receita acima de R$ 3,6 milhões: ISS ou ICMS são pagos fora do DAS. Confirme com o contador.');
  if (rbt12 > SN_LIMIT) warnings.push('Receita acima de R$ 4,8 milhões: a empresa sai do Simples. Fale com o contador agora.');
  if (y >= 2027) warnings.push('Tabelas de 2027 foram republicadas (CGSN 190 e 196/2026). Confira o valor no PGDAS-D antes de pagar.');
  if (lines.some((l) => l.annex === 'IV')) warnings.push('Anexo IV: o INSS patronal é pago fora do DAS.');
  return { amount: fromCents(total), lines, rbt12: round2(rbt12), fator_r: fatorR, warnings, review: warnings.length > 0 };
}

/** Receita de 12 meses para a faixa: soma dos 12 anteriores ou, com menos de 12 meses de vida, média × 12 (no 1º mês, a do próprio mês × 12). */
export function rbt12Of(revByMonth, month, openedOn) {
  const prev = Array.from({ length: 12 }, (_, i) => addMonths(month, -12 + i));
  const open = openedOn ? openedOn.slice(0, 7) : null;
  const valid = open ? prev.filter((m) => m >= open) : prev;
  const sum = valid.reduce((a, m) => a + (revByMonth[m] || 0), 0);
  if (open && valid.length === 0) return { rbt12: round2((revByMonth[month] || 0) * 12), sum12: revByMonth[month] || 0, months: 0 };
  if (open && valid.length < 12) return { rbt12: round2((sum / valid.length) * 12), sum12: round2(sum), months: valid.length };
  return { rbt12: round2(sum), sum12: round2(sum), months: 12 };
}

// ---------------- folha: tabelas de 2026 (INSS, teto e IRRF com a redução da Lei 15.270/2025) ----------------
const PAY = { 2026: { min: 1621, cap: 8475.55, inss: [[1621, 7.5], [2902.84, 9], [4354.27, 12], [8475.55, 14]], ir: [[2428.8, 0, 0], [2826.65, 7.5, 182.16], [3751.05, 15, 394.16], [4664.68, 22.5, 675.49], [Infinity, 27.5, 908.73]], simpl: 607.2 } };
const payYear = (y) => { const k = PAY[y] ? y : Math.max(...Object.keys(PAY).map(Number)); return { t: PAY[k], year: k, review: k !== Number(y) }; };
export function inssEmployee(gross, y) {
  const { t } = payYear(y); let prev = 0; let v = 0;
  for (const [lim, p] of t.inss) { const base = Math.min(gross, lim) - prev; if (base <= 0) break; v += base * p / 100; prev = lim; }
  return Math.floor(v * 100 + 1e-6) / 100;
}
export const inssOwner = (gross, y) => round2(Math.min(gross, payYear(y).t.cap) * 0.11);
const irTable = (base, t) => { const [, p, d] = t.ir.find(([l]) => base <= l); return Math.max(0, base * p / 100 - d); };
export function irrf(gross, inss, y) {
  const { t } = payYear(y);
  const tax = irTable(gross - Math.max(inss, t.simpl), t);
  const red = gross <= 5000 ? tax : gross <= 7350 ? Math.max(0, 978.62 - 0.133145 * gross) : 0;
  return round2(Math.max(0, tax - red));
}
/** pessoas = [{ kind: 'socio'|'clt', gross }] */
export function payroll(people, y) {
  const info = payYear(y);
  const rows = (people || []).map((p) => {
    const g = Number(p.gross) || 0; const socio = p.kind === 'socio';
    const inss = socio ? inssOwner(g, y) : inssEmployee(g, y); const ir = irrf(g, inss, y);
    return { ...p, gross: g, inss, ir, net: round2(g - inss - ir), fgts: socio ? 0 : round2(g * 0.08) };
  });
  const s = (k) => round2(rows.reduce((a, r) => a + r[k], 0));
  return { rows, gross: s('gross'), inss: s('inss'), ir: s('ir'), net: s('net'), fgts: s('fgts'), withheld: round2(s('inss') + s('ir')), table_year: info.year, review: info.review };
}

// ---------------- comparação de regimes (12 meses; regras vigentes em dezembro de 2026) ----------------
export function compareRegimes({ revenue, annex, owners12 = 0, salaries12 = 0, payroll12 = owners12 + salaries12 * 1.08, issPct = 5, icmsPct = 0, profitPct = 30, goods = false }) {
  const row = (key, label, parts, note) => ({ key, label, parts: Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, round2(v)])), total: round2(Object.values(parts).reduce((a, b) => a + b, 0)), note });
  const out = []; const a = annex || 'III'; const fr = revenue > 0 ? payroll12 / revenue : 0;
  if (revenue <= SN_LIMIT) {
    const mk = (x, note, key) => { const r = simplesRate(x, revenue); return row(key, `Simples, Anexo ${x}`, { das: revenue * r.effective, ...(x === 'IV' ? { cpp: owners12 * 0.2 + salaries12 * 0.22 } : {}) }, note); };
    if (a === 'R') { const cur = effectiveAnnex('R', fr); out.push(mk('III', cur === 'III' ? 'Com a folha de hoje' : 'Se a folha chegar a 28% da receita', cur === 'III' ? 'simples' : 'simples_alt'));
      out.push(mk('V', cur === 'V' ? 'Com a folha de hoje' : 'Se a folha cair abaixo de 28%', cur === 'V' ? 'simples' : 'simples_alt')); }
    else out.push(mk(a, 'Regime único, uma guia por mês', 'simples'));
  }
  const local = goods ? { icms: revenue * icmsPct / 100 } : { iss: revenue * issPct / 100 };
  const cpp = owners12 * 0.2 + salaries12 * 0.268;
  const pj = (base) => ({ irpj: base * 0.15 + Math.max(0, base - 240000) * 0.1, csll: 0 });
  const bIr = revenue * (goods ? 0.08 : 0.32); const bCs = revenue * (goods ? 0.12 : 0.32);
  if (revenue <= 78000000) out.push(row('presumido', 'Lucro Presumido', { ...pj(bIr), csll: bCs * 0.09, pis_cofins: revenue * 0.0365, ...local, cpp }, goods ? 'Base de 8% e 12% para venda de mercadorias' : 'Base de 32% para serviços'));
  const lucro = Math.max(0, revenue * profitPct / 100);
  out.push(row('real', 'Lucro Real', { ...pj(lucro), csll: lucro * 0.09, pis_cofins: revenue * 0.0365, ...local, cpp }, `Com lucro de ${profitPct}% da receita`));
  const cand = out.filter((x) => x.key !== 'simples_alt'); const best = cand.reduce((m, x) => (x.total < m.total ? x : m), cand[0]);
  return { rows: out, best: best.key, fator_r: fr, premises: [
    `ISS de ${issPct}% e lucro de ${profitPct}% são premissas: ajuste no perfil da empresa.`,
    'INSS patronal: 20% sobre pró-labore e 26,8% sobre salários (RAT de 1% e terceiros). Não inclui retenções, FGTS nem o custo da contabilidade.',
    'PIS e Cofins de 3,65% no Presumido e no Real. No Real, a alíquota e os créditos dependem da atividade.',
    'Regras de dezembro de 2026. A partir de 1º de março de 2027 a CBS entra no lugar de PIS e Cofins.',
    ...(revenue > 5000000 ? ['Receita acima de R$ 5 milhões: a LC 224/2025 aumenta a base do Presumido. Peça a conta ao contador.'] : []),
    'A escolha final precisa ser confirmada pelo contador responsável.'] };
}

// ---------------- IRPF, declaração anual (ano-calendário 2026) ----------------
export function irpf({ taxable = 0, inss = 0, health = 0, education = [], dependents = 0, alimony = 0, withheld = 0, year = 2026 }) {
  const edu = education.reduce((a, v) => a + Math.min(Number(v) || 0, 3561.5), 0);
  const dep = dependents * 2275.08; const full = round2(inss + health + edu + dep + alimony);
  const simpl = round2(Math.min(taxable * 0.2, 17640));
  const t = (base) => { const T = [[29145.6, 0, 0], [33919.8, 7.5, 2185.92], [45012.6, 15, 4729.91], [55976.16, 22.5, 8105.86], [Infinity, 27.5, 10904.76]]; const [, p, d] = T.find(([l]) => base <= l); return Math.max(0, base * p / 100 - d); };
  // Lei 15.270/2025: zera até R$ 60.000 e reduz aos poucos até R$ 88.200 de renda tributável no ano
  const red = (tax) => (taxable <= 60000 ? tax : taxable <= 88200 ? Math.min(tax, Math.max(0, 8429.73 - 0.095575 * taxable)) : 0);
  const calc = (ded) => { const tax = t(Math.max(0, taxable - ded)); const due = round2(tax - red(tax)); return { deductions: ded, tax: due, withheld: round2(withheld), balance: round2(due - withheld) }; };
  const completo = calc(full); const simplificado = calc(simpl);
  return { taxable: round2(taxable), completo, simplificado, best: completo.tax <= simplificado.tax ? 'completo' : 'simplificado', saving: round2(Math.abs(completo.tax - simplificado.tax)), education_used: round2(edu), dependents_value: round2(dep), review: year !== 2026 };
}

// ---------------- datas: feriados nacionais e dias úteis bancários ----------------
export function addMonths(m, k) { const [y, mm] = m.split('-').map(Number); const d = new Date(Date.UTC(y, mm - 1 + k, 1)); return d.toISOString().slice(0, 7); }
const iso = (d) => d.toISOString().slice(0, 10);
const plus = (s, n) => { const d = new Date(`${s}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
function easter(y) { const a = y % 19; const b = Math.floor(y / 100); const c = y % 100; const d = Math.floor(b / 4); const e = b % 4; const f = Math.floor((b + 8) / 25); const g = Math.floor((b - f + 1) / 3); const h = (19 * a + b - d - g + 15) % 30; const i = Math.floor(c / 4); const k = c % 4; const l = (32 + 2 * e + 2 * i - h - k) % 7; const m = Math.floor((a + 11 * h + 22 * l) / 451); const mo = Math.floor((h + l - 7 * m + 114) / 31); const da = ((h + l - 7 * m + 114) % 31) + 1; return `${y}-${String(mo).padStart(2, '0')}-${String(da).padStart(2, '0')}`; }
const cache = new Map();
export function holidays(y) {
  if (!cache.has(y)) { const p = easter(y); cache.set(y, new Set([...['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '11-20', '12-25'].map((x) => `${y}-${x}`), plus(p, -48), plus(p, -47), plus(p, -2), plus(p, 60)])); }
  return cache.get(y);
}
export const isBusiness = (s) => { const w = new Date(`${s}T12:00:00Z`).getUTCDay(); return w !== 0 && w !== 6 && !holidays(Number(s.slice(0, 4))).has(s); };
/** rule 'depois' adia para o próximo dia útil; 'antes' antecipa para o anterior. */
export function dueOn(month, day, rule) { let s = `${month}-${String(day).padStart(2, '0')}`; while (!isBusiness(s)) s = plus(s, rule === 'antes' ? -1 : 1); return s; }
export function lastBusiness(month) { let s = plus(`${addMonths(month, 1)}-01`, -1); while (!isBusiness(s)) s = plus(s, -1); return s; }
export function nthBusiness(month, n) { let s = `${month}-01`; let k = isBusiness(s) ? 1 : 0; while (k < n) { s = plus(s, 1); if (isBusiness(s)) k++; } return s; }

// ---------------- obrigações do mês por regime ----------------
export const REGIMES = { mei: 'MEI', simples: 'Simples Nacional', presumido: 'Lucro Presumido', real: 'Lucro Real', autonomo: 'Autônomo', associacao: 'Associação sem fins lucrativos' };
const LATE = { das: 'Multa de 0,33% ao dia, até 20%, mais juros (Selic).', decl: '2% ao mês sobre o imposto, com mínimo de R$ 50, já no dia seguinte.', fed: 'Multa de 0,33% ao dia, até 20%, mais juros, e pode travar a certidão.', fgts: 'Multa e juros, e bloqueia o CRF.', other: 'Multa por atraso na entrega.' };
/** Lista o que nasce no mês de competência `month`. ctx = { regime, hasPeople, das, pay, issPct, issDay, revenue, quarter } */
export function obligationsFor(month, ctx) {
  const n1 = addMonths(month, 1); const [y, mm] = month.split('-').map(Number); const out = [];
  const add = (kind, title, hint, due, amount, late, extra = {}) => out.push({ kind, title, hint, due_date: due, amount: amount == null ? null : round2(amount), late, type: extra.type || 'guia', memo: extra.memo || null, review: !!extra.review });
  const r = ctx.regime; const p = ctx.pay;
  if (r === 'mei') {
    const t = payYear(y); add('das_mei', 'DAS do MEI', 'Valor fixo do mês', dueOn(n1, 20, 'depois'), t.t.min * 0.05 + (ctx.goods ? 1 : 0) + (ctx.services ? 5 : 0), LATE.das, { review: t.review, memo: [['5% do salário mínimo', round2(t.t.min * 0.05)], ...(ctx.goods ? [['ICMS (comércio)', 1]] : []), ...(ctx.services ? [['ISS (serviços)', 5]] : [])] });
    if (mm === 12) add('dasn', 'Declaração anual do MEI (DASN-SIMEI)', `Faturamento de ${y}`, lastDay(`${y + 1}-05`), null, 'Mínimo de R$ 50.', { type: 'declaracao' });
  }
  if (r === 'simples') {
    const due = dueOn(n1, 20, 'depois');
    add('pgdas', 'Declaração do Simples (PGDAS-D)', 'É ela que gera o DAS', due, null, LATE.decl, { type: 'declaracao' });
    add('das', 'DAS, imposto do Simples', 'Junta os impostos da venda numa guia só', due, ctx.das.amount, LATE.das, { review: ctx.das.review, memo: ctx.das });
    if (mm === 12) add('defis', 'Defis, resumo anual da empresa', `Dados de ${y}`, `${y + 1}-03-31`, null, '2% ao mês, com mínimo de R$ 200.', { type: 'declaracao' });
  }
  if (r === 'presumido' || r === 'real') {
    const old = month <= '2027-02'; const pis = ctx.revenue * 0.0365;
    add('pis_cofins', old ? 'PIS e Cofins' : 'CBS', old ? '3,65% da receita do mês' : 'Substitui PIS e Cofins desde 1º de março de 2027', dueOn(n1, 25, 'antes'), old && r === 'presumido' ? pis : null, LATE.fed, { review: !old || r === 'real' });
    if (mm % 3 === 0 && r === 'presumido') { const q = ctx.quarter; const b = q * (ctx.goods && !ctx.services ? 0.08 : 0.32); const c = q * (ctx.goods && !ctx.services ? 0.12 : 0.32);
      add('irpj', 'IRPJ do trimestre', '15% sobre a base, mais 10% do que passar de R$ 60 mil', lastBusiness(n1), b * 0.15 + Math.max(0, b - 60000) * 0.1, LATE.fed, { review: ctx.goods && ctx.services });
      add('csll', 'CSLL do trimestre', '9% sobre a base', lastBusiness(n1), c * 0.09, LATE.fed, { review: ctx.goods && ctx.services }); }
    if (mm % 3 === 0 && r === 'real') { add('irpj', 'IRPJ do trimestre', 'Sobre o lucro ajustado, com o contador', lastBusiness(n1), null, LATE.fed, { review: true }); add('csll', 'CSLL do trimestre', 'Sobre o lucro ajustado, com o contador', lastBusiness(n1), null, LATE.fed, { review: true }); }
    if (ctx.services && ctx.issDay) add('iss', 'ISS da prefeitura', `${ctx.issPct}% dos serviços do mês`, dueOn(n1, ctx.issDay, 'depois'), ctx.servicesRevenue * ctx.issPct / 100, 'Conforme a prefeitura.', { review: true });
    if (old) add('efd_contrib', 'EFD-Contribuições', 'Detalha PIS e Cofins', nthBusiness(addMonths(month, 2), 10), null, LATE.other, { type: 'declaracao' });
    add('reinf', 'EFD-Reinf', 'Retenções de serviços e lucros', dueOn(n1, 15, 'antes'), null, LATE.other, { type: 'declaracao' });
    if (mm === 12) { add('ecd', 'ECD, contabilidade digital', 'Assinada pelo contador com CRC', lastBusiness(`${y + 1}-06`), null, LATE.other, { type: 'declaracao' }); add('ecf', 'ECF, resumo do IRPJ e da CSLL', `Ano de ${y}`, lastBusiness(`${y + 1}-07`), null, LATE.other, { type: 'declaracao' }); }
  }
  if (r === 'associacao' && mm === 12) add('ecf', 'ECF da associação', `Ano de ${y}`, lastBusiness(`${y + 1}-07`), null, LATE.other, { type: 'declaracao' });
  if (r === 'autonomo') {
    add('carne_leao', 'Carnê-leão', 'Sobre o que recebeu de pessoas físicas', lastBusiness(n1), irrf(ctx.revenue, 0, y), LATE.fed, { review: true });
    const t = payYear(y); add('gps', 'INSS do autônomo', '20% do que recebeu, até o teto', dueOn(n1, 15, 'depois'), Math.min(Math.max(ctx.revenue, t.t.min), t.t.cap) * 0.2, LATE.fed, { review: true });
  }
  if (p && p.rows.length && r !== 'autonomo') {
    const patronal = ['presumido', 'real', 'associacao'].includes(r) || ctx.annexIV; const pat = patronal ? p.rows.reduce((a, x) => a + x.gross * (x.kind === 'socio' ? 0.2 : r === 'simples' ? 0.22 : 0.268), 0) : 0;
    if (r !== 'mei') add('inss_ir', patronal ? 'INSS e IR da folha (DCTFWeb)' : 'INSS e IR retidos (DCTFWeb)', patronal ? 'Retidos das pessoas e a parte da empresa' : 'Descontados do pró-labore e do salário', dueOn(n1, 20, 'antes'), p.withheld + pat, LATE.fed, { review: p.review || patronal, memo: [['INSS descontado', p.inss], ['Imposto de renda descontado', p.ir], ...(patronal ? [['INSS da empresa', round2(pat)]] : [])] });
    if (p.fgts > 0) add('fgts', 'FGTS Digital', '8% dos salários', dueOn(n1, 20, 'antes'), p.fgts, LATE.fgts, { review: p.review });
    if (r !== 'mei') add('esocial', 'eSocial, fechamento da folha', 'Folha do mês', dueOn(n1, 15, 'antes'), null, LATE.other, { type: 'declaracao' });
  }
  return out.sort((a, b) => (a.due_date < b.due_date ? -1 : a.due_date > b.due_date ? 1 : 0));
}
const lastDay = (m) => plus(`${addMonths(m, 1)}-01`, -1);
/** Multa de mora (Lei 9.430/1996, art. 61): 0,33% por dia, até 20%. Os juros (Selic) saem na guia oficial. */
export const lateFine = (amount, days) => round2(amount * Math.min(20, 0.33 * Math.max(0, days)) / 100);
export { plus as addDays };
