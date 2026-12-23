// Lançamentos que chegam dos sistemas LORLER (ORBI, ANIBI, TORVEN, APOLVEN, RUSTEN): um item = uma conta a pagar/receber.
// Regra: enquanto a baixa é da própria integração, o CIFREN acompanha o sistema de origem (muda, estorna e cancela sozinho).
// Baixa feita por uma pessoa aqui, ou já conciliada com o extrato, nunca é desfeita pela integração.
import { HttpError, today, round2, toCents } from '../util.js';
import { audit } from '../audit.js';
import { needsApproval, requestApproval } from './approvals.js';
import { PAID, settleTitle, refreshStatus } from '../routes/titles.js';

const digitsOf = (v) => String(v || '').replace(/\D/g, '');
const by = (src) => ({ id: null, name: `Integração ${src.toUpperCase()}` });
const cancelledHere = (src) => `Cancelado no ${src.toUpperCase()}`;

// nome da categoria no sistema de origem → categoria padrão do CIFREN (o que não estiver aqui entra com o próprio nome)
const ALIAS = {
  receita: { 'serviços': 'Prestação de serviços', 'ordens de serviço': 'Prestação de serviços', 'serviços externos': 'Prestação de serviços', 'pacotes': 'Prestação de serviços',
    'comissões': 'Prestação de serviços', 'crédito de cliente': 'Prestação de serviços', 'vales-presente': 'Prestação de serviços', 'assinaturas': 'Mensalidades',
    'produtos': 'Vendas de produtos', 'venda de materiais': 'Vendas de produtos' },
  despesa: { 'taxas de cartão': 'Tarifas de maquininha', 'taxa de antecipação': 'Tarifas de maquininha', 'tarifas bancárias': 'Taxas bancárias', 'produtos e insumos': 'Matéria-prima e insumos',
    'compra de materiais': 'Matéria-prima e insumos', 'gases e consumíveis': 'Matéria-prima e insumos', 'impostos': 'Outros impostos', 'estornos': 'Devoluções e estornos' },
};
const GROUP = { 'Devoluções e estornos': 'deducoes' };

async function categoryFor(db, name, kind) {
  if (!name) return null;
  const type = kind === 'pagar' ? 'despesa' : 'receita';
  const find = (n) => db.one('select id from categories where lower(name)=lower($1) and type=$2 and active order by parent_id nulls last limit 1', [n, type]);
  const hit = await find(name); if (hit) return hit.id;
  const target = ALIAS[type][name.toLowerCase()] || name;
  const mapped = target !== name && await find(target); if (mapped) return mapped.id;
  const c = await db.one('insert into categories (org_id, name, type, dre_group) values ($1,$2,$3,$4) returning id',
    [db.orgId, target, type, GROUP[target] || (type === 'receita' ? 'receita_bruta' : 'despesas_operacionais')]);
  return c.id;
}

/** Conta onde entra/sai o dinheiro registrado no outro sistema: a escolhida na conexão ou "<SISTEMA> (movimento)", criada sozinha. */
async function accountFor(db, key, companyId, wanted) {
  if (wanted) { const a = await db.one('select id from bank_accounts where company_id=$1 and active and lower(name)=lower($2) limit 1', [companyId, wanted]); if (a) return a.id; }
  if (key.settings?.account_id) { const a = await db.one('select id from bank_accounts where id=$1 and active and company_id=$2', [key.settings.account_id, companyId]); if (a) return a.id; }
  const name = `${key.system.toUpperCase()} (movimento)`;
  const a = await db.one('select id from bank_accounts where company_id=$1 and active and name=$2 limit 1', [companyId, name]);
  if (a) return a.id;
  return (await db.one("insert into bank_accounts (org_id, company_id, name, type, opening_balance, opening_date) values ($1,$2,$3,'caixa',0,'2000-01-01') returning id", [db.orgId, companyId, name])).id;
}

async function payIt(db, req, key, titleId, m) {
  const t = await db.one(`select t.*, ${PAID} as paid_now from titles t where t.id=$1`, [titleId]);
  const open = round2(Number(t.amount) - Number(t.paid_now));
  if (open <= 0) return;
  const account = await accountFor(db, key, t.company_id, m.paid.account_name);
  const day = today();
  await settleTitle(db, req, t, { account_id: account, paid_at: m.paid.paid_at > day ? day : m.paid.paid_at, amount: Math.min(open, round2(m.paid.amount || open)), method: 'outro', notes: 'Baixa vinda da integração' }, 'integracao');
}

/** Baixas ativas do título e se todas podem ser desfeitas pela integração. */
async function paymentsOf(db, titleId) {
  const rows = await db.all(`select s.id, s.amount, s.paid_at, s.origin, exists(select 1 from statement_lines l where l.settlement_id=s.id and l.status='conciliada') as reconciled
      from settlements s where s.title_id=$1 and s.reversed_at is null`, [titleId]);
  return { rows, any: rows.length > 0, ours: rows.length > 0 && rows.every((s) => s.origin === 'integracao' && !s.reconciled) };
}
async function undo(db, req, src, t, pays, why) {
  await db.query('update settlements set reversed_at=now(), reverse_reason=$2 where id = any($1::uuid[])', [pays.rows.map((s) => s.id), why]);
  await refreshStatus(db, t.id);
  await audit(db, { actor: by(src), req, action: 'baixa.estornada', entity: 'title', entityId: t.id, summary: `${t.description}: ${why}` });
}

async function follow(db, req, key, t, m) {
  const src = key.system; const id = t.id; const out = (result, extra = {}) => ({ external_id: m.external_id, result, id, ...extra });
  const pays = await paymentsOf(db, id);
  if (m.status === 'cancelado') {
    if (t.status === 'cancelado') return out('unchanged');
    if (pays.any && !pays.ours) return out('conflict', { error: 'Já tem baixa feita ou conciliada no CIFREN; estorne lá.' });
    if (pays.any) await undo(db, req, src, t, pays, `Desfeito no ${src.toUpperCase()}`);
    await db.query("update titles set status='cancelado', cancel_reason=$2, cancelled_at=now(), updated_at=now(), version=version+1 where id=$1", [id, cancelledHere(src)]);
    await audit(db, { actor: by(src), req, action: 'titulo.cancelado', entity: 'title', entityId: id, summary: `${t.description}: ${cancelledHere(src)}` });
    return out('cancelled');
  }
  if (t.status === 'cancelado') {
    if (t.cancel_reason !== cancelledHere(src)) return out('unchanged'); // cancelado por uma pessoa no CIFREN: continua cancelado
    await db.query("update titles set status='aberto', cancel_reason=null, cancelled_at=null, updated_at=now(), version=version+1 where id=$1", [id]);
  }
  const same = Number(t.amount) === round2(m.amount) && String(t.due_date) === m.due_date && t.description === m.description;
  const paidNow = pays.rows.reduce((a, s) => a + toCents(s.amount), 0);
  const day = today(); const when = m.paid && (m.paid.paid_at > day ? day : m.paid.paid_at);
  const samePay = m.paid === undefined ? true : m.paid === null ? !pays.any
    : pays.any && paidNow === toCents(Math.min(round2(m.amount), round2(m.paid.amount || m.amount))) && pays.rows.every((s) => String(s.paid_at) === when);
  if (pays.any && !pays.ours) return out('unchanged'); // baixa de uma pessoa: vale o que foi feito no CIFREN
  if (same && samePay && t.status !== 'cancelado') return out('unchanged');
  if (pays.any && (!same || !samePay)) await undo(db, req, src, t, pays, `Alterado no ${src.toUpperCase()}`);
  if (!same) await db.query('update titles set amount=$2, due_date=$3, description=$4, updated_at=now(), version=version+1 where id=$1', [id, round2(m.amount), m.due_date, m.description]);
  // mudou de valor sem dizer nada sobre pagamento (contrato antigo): refaz a mesma baixa
  const pay = m.paid || (m.paid === undefined && pays.any ? { paid_at: String(pays.rows[0].paid_at) } : null);
  if (pay && t.approval_status === 'pendente') return out('updated', { pending: true });
  if (pay && t.approval_status !== 'reprovado') await payIt(db, req, key, id, { ...m, paid: pay });
  return out('updated');
}

/** Grava um item (dentro de orgTx). key = linha de integration_keys. */
export async function applyMovement(db, req, key, m) {
  const src = key.system;
  const comps = await db.all("select id, regexp_replace(coalesce(document,''),'\\D','','g') as doc from companies where active");
  const digits = digitsOf(m.company_document);
  const company = digits ? comps.find((c) => c.doc === digits) : comps.length === 1 ? comps[0] : null;
  if (!company) throw new HttpError(400, digits ? 'Empresa (CNPJ) não encontrada no CIFREN.' : 'O CIFREN tem mais de uma empresa: gere lá um código novo escolhendo a empresa e conecte de novo.');
  const ex = await db.one('select * from titles where source=$1 and external_id=$2 order by (company_id=$3) desc limit 1 for update', [src, m.external_id, company.id]);
  if (ex) return follow(db, req, key, ex, m);
  if (m.status === 'cancelado') return { external_id: m.external_id, result: 'skipped' };
  let cp = null;
  if (m.counterparty) {
    const cd = digitsOf(m.counterparty.document);
    cp = (cd && await db.one("select id from counterparties where regexp_replace(coalesce(document,''),'\\D','','g')=$1 limit 1", [cd]))
      || await db.one('select id from counterparties where lower(name)=lower($1) limit 1', [m.counterparty.name])
      || await db.one('insert into counterparties (org_id, kind, name, document, email, notes) values ($1,$2,$3,$4,$5,$6) returning id',
        [db.orgId, m.kind === 'pagar' ? 'fornecedor' : 'cliente', m.counterparty.name, m.counterparty.document || null, m.counterparty.email || null, `Criado pela integração ${src.toUpperCase()}`]);
  }
  const cat = await categoryFor(db, m.category_name, m.kind);
  const approval = m.kind === 'pagar' && await needsApproval(db, 'title', company.id, m.amount);
  const t = await db.one(`insert into titles (org_id, company_id, kind, description, counterparty_id, category_id, document_number, competence_date, due_date, amount, source, external_id, approval_status, notes)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) returning id`,
  [db.orgId, company.id, m.kind, m.description, cp?.id || null, cat, m.document_number || null, m.competence_date || m.due_date, m.due_date, round2(m.amount), src, m.external_id,
    approval ? 'pendente' : null, `Importado do ${src.toUpperCase()}`]);
  if (approval) await requestApproval(db, { ...req, user: by(src) }, { entity: 'title', entityId: t.id, companyId: company.id, amount: m.amount, summary: `${m.description} (${src.toUpperCase()})` });
  if (m.paid && !approval) await payIt(db, req, key, t.id, m);
  await audit(db, { actor: by(src), req, action: 'integracao.movimento', entity: 'title', entityId: t.id, summary: `${m.description}: R$ ${round2(m.amount).toFixed(2)}` });
  return { external_id: m.external_id, result: 'created', id: t.id, ...(m.paid && approval ? { pending: true } : {}) };
}
