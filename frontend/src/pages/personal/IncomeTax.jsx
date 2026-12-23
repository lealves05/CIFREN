import { useState } from 'react';
import { Plus, Pencil, Trash2, Landmark } from 'lucide-react';
import { api, qs, errorMessage } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { money } from '../../lib/format';
import { useUI } from '../../context/UIContext';
import Modal from '../../components/Modal';
import MoneyInput from '../../components/MoneyInput';
import { Input, Select, Loading, ErrorState, EmptyState, Badge, InlineError, SubmitButton, cx } from '../../components/ui';
import { Notice } from '../../components/kit';

const KINDS = { renda: ['Renda tributável', 'Pró-labore, salário, aluguel recebido'], inss: ['INSS pago', 'Está no informe de rendimentos'], irrf: ['Imposto já descontado', 'Retido na fonte durante o ano'], saude: ['Saúde', 'Plano, consulta, exame, dentista. Sem limite'], educacao: ['Educação', 'Escola e faculdade, até R$ 3.561,50 por pessoa'], dependente: ['Dependente', 'Abate R$ 2.275,08 cada'], pensao: ['Pensão alimentícia', 'Só a definida em acordo ou na Justiça'], isento: ['Rendimento isento', 'Lucro distribuído, poupança. Entra na declaração, fora desta conta'], bem: ['Bem', 'Imóvel, carro, conta, investimento'], divida: ['Dívida', 'Saldo no fim do ano'] };

/** Imposto de renda da pessoa física: junta tudo durante o ano e já mostra a conta. */
export default function IncomeTax({ space }) {
  const now = new Date().getFullYear(); const [year, setYear] = useState(now); const base = `/personal/spaces/${space.id}/ir`; const s = useAsync(() => api.get(`${base}${qs({ year })}`), [space.id, year]); const [m, setM] = useState(null); const { toast, confirm } = useUI(); const edit = space.role !== 'visualizador'; const d = s.data;
  if (s.loading && !d) return <Loading />; if (s.error) return <ErrorState error={s.error} onRetry={s.reload} />;
  const del = async (i) => { if (!(await confirm({ title: 'Apagar este item?', message: i.description, confirmText: 'Apagar', danger: true }))) return; try { await api.del(`${base}/${i.id}`); s.reload(); } catch (e) { toast(errorMessage(e), 'error'); } };
  const r = d.result; const best = r[r.best]; const novo = (kind) => setM({ kind, description: '', person: '', amount: null, has_receipt: false, year });
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3"><Select label="Ano" className="w-32" value={year} onChange={(e) => setYear(Number(e.target.value))}>{[now, now - 1, now - 2].map((y) => <option key={y}>{y}</option>)}</Select>{edit && <button type="button" className="btn-primary" onClick={() => novo('renda')}><Plus className="h-4 w-4" aria-hidden="true" /> Adicionar</button>}</div>
      {r.taxable > 0 && <div className="grid gap-3 sm:grid-cols-2">{[['completo', 'Declaração completa', 'Usa os seus gastos'], ['simplificado', 'Declaração simplificada', 'Desconto padrão de 20%, até R$ 17.640']].map(([k, l, h]) => <div key={k} className={cx('rounded-app-sm border p-4', r.best === k ? 'border-accent bg-accent/10' : 'border-line')}>
        <div className="flex items-center justify-between gap-2"><span className="text-sm font-semibold">{l}</span>{r.best === k && <Badge tone="positive">Melhor para você</Badge>}</div><p className="text-xs text-ink-faint">{h}</p><div className="mt-2 text-xl font-semibold tabular-nums">{r[k].balance >= 0 ? 'A pagar: ' : 'A receber: '}{money(Math.abs(r[k].balance))}</div>
        <p className="mt-1 text-xs text-ink-soft">Imposto de {money(r[k].tax)}, menos {money(r[k].withheld)} já descontado. Deduções: {money(r[k].deductions)}.</p></div>)}</div>}
      {r.taxable > 0 && r.saving > 0 && <p className="text-sm">Escolher a {r.best === 'completo' ? 'completa' : 'simplificada'} economiza <strong>{money(r.saving)}</strong>.{best.balance > 0 && ` Guarde ${money(best.balance)} até maio.`}</p>}
      {r.review && <Notice tone="warn" title="Conta com as tabelas de 2026">As regras de {year} são diferentes. Use só como ideia.</Notice>}
      {d.missing_receipts > 0 && <Notice tone="warn" title={`${d.missing_receipts} ${d.missing_receipts === 1 ? 'item está' : 'itens estão'} sem comprovante`}>Sem recibo ou informe, a Receita pode negar a dedução. Guarde por 5 anos.</Notice>}
      {!d.items.length ? <EmptyState icon={Landmark} title="Junte ao longo do ano, não em abril">Coloque o pró-labore, o plano de saúde, a escola e os dependentes. O CIFREN mostra qual declaração sai mais barata.</EmptyState> : <ul className="divide-y divide-line rounded-app-sm border border-line">{d.items.map((i) => <li key={i.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5 text-sm"><div className="min-w-0 flex-1 basis-48"><div className="font-medium">{i.description}</div><div className="text-xs text-ink-faint">{KINDS[i.kind][0]}{i.person && `, ${i.person}`}</div></div>
        {!['dependente', 'bem', 'divida', 'isento'].includes(i.kind) && <Badge tone={i.has_receipt ? 'positive' : 'warn'}>{i.has_receipt ? 'Com comprovante' : 'Sem comprovante'}</Badge>}<span className="font-semibold tabular-nums">{i.kind === 'dependente' ? '' : money(i.amount)}</span>
        {edit && <span><button type="button" className="btn-ghost btn-icon" aria-label={`Editar ${i.description}`} onClick={() => setM({ ...i, year })}><Pencil className="h-4 w-4" /></button><button type="button" className="btn-ghost btn-icon" aria-label={`Apagar ${i.description}`} onClick={() => del(i)}><Trash2 className="h-4 w-4" /></button></span>}</li>)}</ul>}
      <Notice title="O que esta conta não faz">Ela não envia a declaração e não calcula ganho de capital, ações, renda do exterior nem atividade rural. Confira com o programa da Receita antes de enviar.</Notice>
      {m && <ItemModal m={m} base={base} onClose={() => setM(null)} onDone={s.reload} />}
    </div>
  );
}
function ItemModal({ m, base, onClose, onDone }) {
  const [f, setF] = useState(m); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const save = async () => { setBusy(true); setErr(''); try { const b = { year: f.year, kind: f.kind, description: f.description, person: f.person, amount: f.amount || 0, has_receipt: f.has_receipt }; if (m.id) await api.put(`${base}/${m.id}`, b); else await api.post(base, b); await onDone(); onClose(); } catch (e) { setErr(errorMessage(e)); } finally { setBusy(false); } };
  return <Modal open onClose={onClose} title={m.id ? 'Editar item' : 'Novo item'} onSubmit={save} footer={<><button type="button" className="btn-outline" onClick={onClose}>Voltar</button><SubmitButton loading={busy}>Salvar</SubmitButton></>}><div className="grid gap-3 sm:grid-cols-2">
    <Select className="sm:col-span-2" label="Tipo" hint={KINDS[f.kind][1]} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{Object.entries(KINDS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</Select><Input label="Descrição" required value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} maxLength={160} /><Input label="De quem é" hint="Em branco: titular" value={f.person} onChange={(e) => setF({ ...f, person: e.target.value })} maxLength={80} />
    {f.kind !== 'dependente' && <MoneyInput label="Valor no ano" value={f.amount} onChange={(v) => setF({ ...f, amount: v })} />}<label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" className="h-4 w-4" checked={f.has_receipt} onChange={(e) => setF({ ...f, has_receipt: e.target.checked })} /> Tenho o comprovante</label></div><div className="mt-3"><InlineError error={err} /></div></Modal>;
}
