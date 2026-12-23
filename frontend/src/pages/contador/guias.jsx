import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CalendarCheck, Plus, CheckCircle2, RotateCcw, Trash2, ArrowRight } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useUI } from '../../context/UIContext';
import { api, qs, errorMessage, notifyCountsChanged } from '../../lib/api';
import { P } from '../../lib/permissions';
import { money, date, monthLong, pct, today, plural } from '../../lib/format';
import Modal from '../../components/Modal';
import MoneyInput from '../../components/MoneyInput';
import { Input, Select, EmptyState, InlineError, SubmitButton, cx } from '../../components/ui';
import { Notice, Segmented } from '../../components/kit';
import { TaxPage, useTax, useCanEdit, ItemBadge, itemValue, Num } from './shared';

const OPEN = ['aberta', 'aprovada']; const DONE = ['paga', 'entregue'];
export function Guias() {
  const [params, setParams] = useSearchParams(); const id = params.get('id'); const edit = useCanEdit(); const [view, setView] = useState('abertas'); const [add, setAdd] = useState(false);
  const y = Number(today().slice(0, 4)); const range = view === 'ano' ? { from: `${y}-01-01`, to: `${y + 1}-01-31` } : { from: today(-400), to: today(120) };
  const state = useTax('/items', { ...range, id }, [view, id]); const items = state.data?.items || []; const sel = items.find((i) => i.id === id);
  const open = items.filter((i) => OPEN.includes(i.status)); const late = open.filter((i) => i.overdue); const shown = view === 'abertas' ? open : view === 'feitas' ? items.filter((i) => DONE.includes(i.status)).reverse() : items.filter((i) => i.due_date >= range.from && i.due_date <= range.to);
  const pick = (v) => setParams(v ? { id: v } : {}); const sum = (a) => a.reduce((x, i) => x + (i.amount || 0), 0); const next30 = open.filter((i) => i.days >= 0 && i.days <= 30);
  return (
    <TaxPage state={state} title="Guias e obrigações" icon={CalendarCheck} subtitle="O que a empresa precisa pagar ou declarar, e o que acontece se atrasar."
      actions={edit && <button type="button" className="btn-primary" onClick={() => setAdd(true)}><Plus className="h-4 w-4" aria-hidden="true" /> Guia avulsa</button>}>
      {() => <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Num label="A pagar em 30 dias" value={money(sum(next30))} sub={plural(next30.filter((i) => i.type === 'guia' && i.amount > 0).length, 'guia', 'guias')} />
          <Num label="Declarações em 30 dias" value={next30.filter((i) => i.type === 'declaracao').length} sub="Sem custo, mas atraso gera multa" />
          <Num label="Atrasadas" value={late.length} tone={late.length ? 'danger' : 'positive'} sub={late.length ? 'Resolva primeiro' : 'Nenhuma'} />
          <Num label="Multa estimada até hoje" value={money(sum(late.map((i) => ({ amount: i.fine }))))} tone={late.some((i) => i.fine) ? 'danger' : undefined} sub="0,33% ao dia, até 20%, sem os juros" />
        </div>
        <Segmented label="Mostrar" value={view} onChange={setView} options={[{ value: 'abertas', label: 'Em aberto' }, { value: 'feitas', label: 'Concluídas' }, { value: 'ano', label: 'Ano inteiro' }]} />
        {!shown.length ? <EmptyState className="card" title="Nada por aqui" /> : <>
          <ul className="card divide-y divide-line md:hidden">{shown.map((i) => <li key={i.id}><button type="button" onClick={() => pick(i.id)} className="focus-ring block w-full px-4 py-3 text-left">
            <span className="flex justify-between gap-3 text-sm"><span className="font-medium">{i.title}</span><span className="shrink-0 font-semibold tabular-nums">{itemValue(i)}</span></span>
            <span className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-faint">Vence {date(i.due_date)}<ItemBadge i={i} /></span></button></li>)}</ul>
          <div className="card hidden overflow-x-auto md:block"><table className="table-clean"><thead><tr><th>O que é</th><th>Mês</th><th>Vence</th><th className="!text-right">Valor</th><th>Se atrasar</th><th>Situação</th><th><span className="sr-only">Abrir</span></th></tr></thead>
            <tbody>{shown.map((i) => <tr key={i.id}><td><div className="font-medium">{i.title}</div><div className="text-xs text-ink-faint">{i.hint}</div></td><td className="whitespace-nowrap">{i.month.split('-').reverse().join('/')}</td><td className="whitespace-nowrap tabular-nums">{date(i.due_date)}</td>
              <td className="whitespace-nowrap text-right font-medium tabular-nums">{itemValue(i)}</td><td className="max-w-[16rem] text-xs text-ink-soft">{i.late}</td><td><ItemBadge i={i} /></td><td className="text-right"><button type="button" className="btn-outline btn-sm" onClick={() => pick(i.id)} aria-label={`Abrir ${i.title} de ${monthLong(i.month)}`}>Abrir</button></td></tr>)}</tbody></table></div>
        </>}
        <Notice title="Como cada guia anda"><ol className="mt-1 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{[['1. Calcular', 'O CIFREN soma receita e folha do mês.'], ['2. Conferir', 'Você vê a conta e gera a guia no site oficial.'], ['3. Aprovar', 'O valor oficial vai para o contas a pagar.'], ['4. Pagar', 'Deu baixa lá, fica paga aqui.']].map(([t, s]) => <li key={t}><strong className="block">{t}</strong>{s}</li>)}</ol></Notice>
      </div>}
      {sel && <ItemModal i={sel} edit={edit} companyId={state.companyId} onClose={() => pick(null)} onDone={state.reload} />}
      <NewItem open={add} onClose={() => setAdd(false)} companyId={state.companyId} onDone={state.reload} />
    </TaxPage>
  );
}

const OFFICIAL = { das: ['PGDAS-D, no Portal do Simples', 'https://www8.receita.fazenda.gov.br/SimplesNacional/'], pgdas: ['PGDAS-D, no Portal do Simples', 'https://www8.receita.fazenda.gov.br/SimplesNacional/'], defis: ['Defis, no Portal do Simples', 'https://www8.receita.fazenda.gov.br/SimplesNacional/'], das_mei: ['PGMEI, no Portal do Simples', 'https://www8.receita.fazenda.gov.br/SimplesNacional/'], dasn: ['DASN-SIMEI, no Portal do Simples', 'https://www8.receita.fazenda.gov.br/SimplesNacional/'],
  fgts: ['FGTS Digital', 'https://fgtsdigital.sistema.gov.br/'], esocial: ['eSocial', 'https://www.gov.br/esocial/'], inss_ir: ['DCTFWeb, no e-CAC', 'https://cav.receita.fazenda.gov.br/'], ecac: ['e-CAC da Receita', 'https://cav.receita.fazenda.gov.br/'] };

/** A conta aberta: de onde saiu o valor e o que fazer. */
function Memo({ i }) {
  const m = i.memo; if (!m) return null; const Row = ({ l, s, v, big }) => <div className="flex justify-between gap-4 py-2.5"><dt className="min-w-0"><span className={cx('block text-sm', big ? 'font-semibold' : '')}>{l}</span>{s && <span className="block text-xs text-ink-faint">{s}</span>}</dt><dd className={cx('shrink-0 text-right tabular-nums', big ? 'text-base font-semibold' : 'text-sm font-medium')}>{v}</dd></div>;
  if (Array.isArray(m)) return <dl className="divide-y divide-line">{m.map(([l, v]) => <Row key={l} l={l} v={money(v)} />)}<Row big l="Total" v={money(i.amount)} /></dl>;
  return (
    <dl className="divide-y divide-line">
      <Row l="Receita dos 12 meses anteriores" s="É ela que define a faixa" v={money(m.rbt12)} />
      {m.lines.map((l) => <div key={l.annex} className="divide-y divide-line"><Row l={`Receita do mês, Anexo ${l.annex}`} s={l.from_r ? `Fator R de ${pct((m.fator_r || 0) * 100)}: ${m.fator_r >= 0.28 ? 'chegou a 28%, usa o Anexo III' : 'abaixo de 28%, usa o Anexo V'}` : null} v={money(l.revenue)} />
        <Row l="Alíquota que vale para você" s={`${l.bracket}ª faixa: (${money(m.rbt12)} × ${String(l.nominal).replace('.', ',')}% − ${money(l.deduct)}) ÷ ${money(m.rbt12)}`} v={pct(l.effective * 100, 4)} /></div>)}
      {!m.lines.length && <Row l="Receita do mês" v={money(0)} />}<Row big l="Valor calculado" v={money(m.amount)} />
      {m.warnings?.length > 0 && <div className="pt-3"><Notice tone="warn"><ul className="list-disc space-y-1 pl-4">{m.warnings.map((w) => <li key={w}>{w}</li>)}</ul></Notice></div>}
    </dl>
  );
}
function ItemModal({ i, edit, companyId, onClose, onDone }) {
  const { can } = useAuth(); const { toast, confirm } = useUI(); const [amount, setAmount] = useState(i.amount); const [due, setDue] = useState(i.due_date); const [doc, setDoc] = useState(''); const [checked, setChecked] = useState(false); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  useEffect(() => { setAmount(i.amount); setDue(i.due_date); setDoc(''); setChecked(false); setErr(''); }, [i.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const run = async (fn, msg) => { setBusy(true); setErr(''); try { await fn(); toast(msg); notifyCountsChanged(); await onDone(); onClose(); } catch (e) { setErr(errorMessage(e)); } finally { setBusy(false); } };
  const guia = i.type === 'guia'; const open = i.status === 'aberta' || i.status === 'sem_valor'; const off = OFFICIAL[i.kind] || (i.manual ? null : OFFICIAL.ecac); const path = `/contador/items/${i.id}`;
  const approve = () => run(() => api.post(`${path}/approve`, { amount, due_date: due, document_number: doc }), 'Guia aprovada. Ela já está no contas a pagar.'); const done = () => run(() => api.post(`${path}/done`, { protocol: doc }), guia ? 'Marcada como paga.' : 'Entrega registrada.');
  const canApprove = edit && guia && open && !i.estimate && can(P.titlesCreate);
  return (
    <Modal open onClose={onClose} size="lg" title={`${i.title}, ${monthLong(i.month)}`} subtitle={`Vence em ${date(i.due_date)}. ${i.hint || ''}`} onSubmit={canApprove ? approve : undefined}
      footer={<>{edit && !i.title_id && DONE.includes(i.status) && <button type="button" className="btn-ghost" disabled={busy} onClick={() => run(() => api.post(`${path}/reopen`), 'Reaberta.')}><RotateCcw className="h-4 w-4" aria-hidden="true" /> Reabrir</button>}
        {edit && i.manual && !i.title_id && <button type="button" className="btn-ghost text-danger" disabled={busy} onClick={async () => { if (await confirm({ title: 'Apagar esta guia avulsa?', message: i.title, confirmText: 'Apagar', danger: true })) run(() => api.del(path), 'Guia apagada.'); }}><Trash2 className="h-4 w-4" aria-hidden="true" /> Apagar</button>}
        {edit && open && !i.estimate && <button type="button" className={guia ? 'btn-outline' : 'btn-cta'} disabled={busy} onClick={done}><CheckCircle2 className="h-4 w-4" aria-hidden="true" /> {guia ? 'Já paguei por fora' : 'Marcar como entregue'}</button>}
        {i.title_id && can(P.titlesView) && <Link to={`/pagar?id=${i.title_id}`} className="btn-primary">Abrir no contas a pagar <ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>}
        {canApprove && <SubmitButton className="btn-cta" loading={busy} disabled={!checked || !(amount > 0) || busy}>Aprovar {amount > 0 ? money(amount) : ''}</SubmitButton>}</>}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2"><ItemBadge i={i} />{i.paid_at && <span className="text-sm text-ink-soft">Paga em {date(i.paid_at)}</span>}{i.protocol && <span className="text-sm text-ink-soft">Protocolo: {i.protocol}</span>}</div>
        {i.overdue && <Notice tone="danger" title={`Atrasada há ${plural(-i.days, 'dia', 'dias')}`}>{i.fine > 0 ? `Multa estimada de ${money(i.fine)}, mais juros. Gere a guia de novo no site oficial: ela sai com o valor corrigido.` : i.late}</Notice>}
        {i.estimate && <Notice title={guia ? 'É uma prévia' : 'Ainda não dá para entregar'}>{guia ? 'O mês ainda não fechou e o valor muda com cada venda. A aprovação abre no dia 1º.' : 'O mês ainda não fechou. A entrega abre no dia 1º do mês que vem.'}</Notice>}
        {i.memo && <section><h3 className="mb-1 text-sm font-semibold">A conta, passo a passo</h3><Memo i={i} /></section>}
        {i.review && !i.memo?.warnings?.length && open && <Notice tone="warn" title="Confira com o contador">Este valor depende de informação que o CIFREN não tem por completo.</Notice>}
        {open && !i.estimate && off && <section className="text-sm"><h3 className="mb-1 font-semibold">O que fazer agora</h3><ol className="list-decimal space-y-1 pl-5 text-ink-soft"><li>Abra <a className="font-medium text-positive underline" href={off[1]} target="_blank" rel="noopener noreferrer">{off[0]}</a>. O CIFREN nunca pede a sua senha do gov.br.</li><li>{guia ? 'Gere a guia e compare com o valor daqui.' : 'Entregue a declaração e guarde o recibo.'}</li><li>{guia ? 'Digite o valor da guia oficial e aprove.' : 'Anote o número do recibo e marque como entregue.'}</li></ol></section>}
        {edit && open && !i.estimate && <div className="grid gap-3 sm:grid-cols-3">
          {guia && <><MoneyInput label="Valor da guia oficial" value={amount} onChange={setAmount} required /><Input label="Vencimento" type="date" value={due} onChange={(e) => setDue(e.target.value)} required /></>}
          <Input label={guia ? 'Número do documento' : 'Número do recibo'} value={doc} onChange={(e) => setDoc(e.target.value)} hint="Se tiver" maxLength={60} /></div>}
        {guia && open && i.amount > 0 && amount > 0 && Math.abs(amount - i.amount) >= 0.01 && <p className="text-sm text-warn">Diferença de {money(Math.abs(amount - i.amount))} para o valor calculado. Vale descobrir o motivo antes de aprovar.</p>}
        {canApprove && <label className="flex cursor-pointer items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 h-4 w-4" checked={checked} onChange={(e) => setChecked(e.target.checked)} /> Conferi o valor e o vencimento com a guia oficial.</label>}
        <InlineError error={err} />
      </div>
    </Modal>
  );
}
function NewItem({ open, onClose, companyId, onDone }) {
  const { toast } = useUI(); const zero = { title: '', due_date: '', amount: null, type: 'guia', hint: '' }; const [f, setF] = useState(zero); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); useEffect(() => { if (open) { setF(zero); setErr(''); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => { setBusy(true); setErr(''); try { await api.post(`/contador/items${qs({ company_id: companyId })}`, f); toast('Guia criada.'); await onDone(); onClose(); } catch (e) { setErr(errorMessage(e)); } finally { setBusy(false); } };
  return <Modal open={open} onClose={onClose} title="Guia avulsa" subtitle="IPTU, taxa de alvará, anuidade do conselho, parcelamento…" onSubmit={save} footer={<><button type="button" className="btn-outline" onClick={onClose}>Voltar</button><SubmitButton loading={busy}>Criar</SubmitButton></>}>
    <div className="grid gap-3 sm:grid-cols-2"><Input className="sm:col-span-2" label="O que é" required value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={160} data-autofocus /><Select label="Tipo" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}><option value="guia">Guia para pagar</option><option value="declaracao">Declaração ou entrega</option></Select>
      <Input label="Vencimento" type="date" required value={f.due_date} onChange={(e) => setF({ ...f, due_date: e.target.value })} />{f.type === 'guia' && <MoneyInput label="Valor" value={f.amount} onChange={(v) => setF({ ...f, amount: v })} />}<Input label="Observação" value={f.hint} onChange={(e) => setF({ ...f, hint: e.target.value })} maxLength={200} /></div><div className="mt-3"><InlineError error={err} /></div></Modal>;
}
