import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Building2, Search, Coins, FileBadge, Plus, Trash2, Pencil } from 'lucide-react';
import { useUI } from '../../context/UIContext';
import { api, qs, errorMessage } from '../../lib/api';
import { money, date, daysUntil, plural } from '../../lib/format';
import Modal from '../../components/Modal';
import MoneyInput from '../../components/MoneyInput';
import { Input, Select, Textarea, EmptyState, Loading, InlineError, SubmitButton, Spinner, Badge, cx } from '../../components/ui';
import { Notice, Panel } from '../../components/kit';
import { TaxPage, useTax, useCanEdit, Num, More } from './shared';

const REGIME_HELP = { mei: 'Uma guia fixa por mês. Receita de até R$ 81 mil por ano.', simples: 'Uma guia por mês, calculada sobre a receita.', presumido: 'Impostos separados, sobre um lucro estimado pela lei.', real: 'Impostos sobre o lucro de verdade. Exige contabilidade completa.', autonomo: 'Pessoa física que presta serviço por conta própria.', associacao: 'Associação, clube ou motoclube sem fins lucrativos.' };
const ANNEX_HELP = { I: 'Loja, revenda, bar e restaurante', II: 'Fábrica, produção própria', III: 'Salão, oficina, manutenção, escola', IV: 'Obra, limpeza, vigilância, advocacia', V: 'Serviço intelectual com folha pequena', R: 'Tecnologia, engenharia, clínica, consultoria: muda conforme a folha' };

/** Perfil: tudo o que o contador precisa saber, com busca pelo CNPJ. */
export function Perfil() {
  const state = useTax('/profile'); const edit = useCanEdit();
  return <TaxPage state={state} title="Perfil da empresa" icon={Building2} subtitle="O contador calcula tudo a partir daqui. Mudou a empresa, mude o perfil.">{(d) => <ProfileForm key={d.company.id} d={d} edit={edit} companyId={state.companyId} />}</TaxPage>;
}
function ProfileForm({ d, edit, companyId }) {
  const { toast } = useUI(); const nav = useNavigate(); const p = d.profile; const [busy, setBusy] = useState(false); const [look, setLook] = useState(false); const [err, setErr] = useState(''); const [found, setFound] = useState(null);
  const [f, setF] = useState(() => ({ regime: p?.regime || '', annex: p?.annex || '', splits: p?.splits || {}, cnae: p?.cnae || '', cnae_desc: p?.cnae_desc || '', cnaes: p?.cnaes || [], city: p?.city || '', uf: p?.uf || '', iss_pct: p?.iss_pct ?? 5, iss_day: p?.iss_day || '', icms_pct: p?.icms_pct ?? 0, profit_pct: p?.profit_pct ?? 30, opened_on: p?.opened_on || '', people: p?.people || [], accountant: { name: '', crc: '', email: '', ...(p?.accountant || {}) } }));
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value })); const person = (i, k, v) => setF((x) => ({ ...x, people: x.people.map((y, j) => (j === i ? { ...y, [k]: v } : y)) }));
  const doc = String(d.company.document || '').replace(/[^A-Za-z0-9]/g, '');
  const lookup = async () => { setLook(true); setErr(''); try { const r = await api.get(`/contador/cnpj/${doc}`); setFound(r); setF((x) => ({ ...x, regime: r.regime || x.regime, annex: x.annex || r.annex || '', cnae: r.cnae, cnae_desc: r.cnae_desc || '', cnaes: r.cnaes, city: r.city || x.city, uf: r.uf || x.uf, opened_on: r.opened_on || x.opened_on })); } catch (e) { setErr(errorMessage(e)); } finally { setLook(false); } };
  const save = async (e) => { e.preventDefault(); setErr(''); if (!f.regime) { setErr('Escolha o regime da empresa.'); return; } setBusy(true); try { await api.put(`/contador/profile${qs({ company_id: companyId })}`, { ...f, annex: f.annex || null, iss_day: f.iss_day || null, opened_on: f.opened_on || null, people: f.people.map((x) => ({ ...x, gross: x.gross || 0 })) }); toast('Perfil salvo. O contador já refez as contas.'); nav('/contador'); } catch (x) { setErr(errorMessage(x)); } finally { setBusy(false); } };
  const company = !['autonomo', 'associacao', 'mei'].includes(f.regime); const annexKeys = Object.keys(d.annexes);
  return (
    <form onSubmit={save} className="space-y-4" noValidate><fieldset disabled={!edit} className="space-y-4">
      <Panel title="1. A empresa" subtitle={d.company.name} actions={edit && doc.length === 14 && <button type="button" className="btn-outline btn-sm" onClick={lookup} disabled={look}>{look ? <Spinner /> : <Search className="h-4 w-4" aria-hidden="true" />} Buscar pelo CNPJ</button>}>
        {doc.length !== 14 && <p className="mb-3 text-sm text-ink-soft">Cadastre o CNPJ em Configurações, Empresas, para o CIFREN buscar estes dados sozinho.</p>}
        {found && <Notice className="mb-3" title={`${found.name}${found.situation ? `, situação ${found.situation.toLowerCase()}` : ''}`}>{found.source}. Confira tudo antes de salvar, principalmente o regime.</Notice>}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><Input label="CNAE principal" value={f.cnae} onChange={set('cnae')} placeholder="0000-0/00" hint="Não sabe? Procure em CNAE e atividades" /><Input label="Atividade" className="lg:col-span-3" value={f.cnae_desc} onChange={set('cnae_desc')} /><Input label="Cidade" value={f.city} onChange={set('city')} /><Input label="UF" value={f.uf} maxLength={2} onChange={set('uf')} /><Input label="Abertura" type="date" value={f.opened_on} onChange={set('opened_on')} hint="Muda a conta no primeiro ano" /></div>
        {f.cnaes.length > 0 && <details className="mt-3 text-sm"><summary className="cursor-pointer text-ink-soft">{plural(f.cnaes.length, 'atividade secundária', 'atividades secundárias')}</summary><ul className="mt-2 space-y-1">{f.cnaes.map((c) => <li key={c.code}><span className="tabular-nums text-ink-faint">{c.code}</span> {c.desc}</li>)}</ul></details>}
      </Panel>
      <Panel title="2. O regime de hoje"><div role="radiogroup" aria-label="Regime" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{Object.entries(d.regimes).map(([k, l]) => <Choice key={k} name="regime" on={f.regime === k} onPick={() => setF({ ...f, regime: k })} title={l} text={REGIME_HELP[k]} />)}</div></Panel>
      {(company || f.regime === 'mei') && <Panel title="3. O que a empresa vende" subtitle={f.regime === 'simples' ? 'O anexo define a tabela do imposto. Em dúvida, confirme com o contador.' : 'Serve para comparar os regimes.'}>
        <div role="radiogroup" aria-label="Atividade" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{annexKeys.map((k) => <Choice key={k} name="annex" on={f.annex === k} onPick={() => setF({ ...f, annex: k })} title={d.annexes[k]} text={ANNEX_HELP[k]} />)}</div>
        {f.regime === 'simples' && d.categories.length > 0 && <details className="mt-4" open={Object.keys(f.splits).length > 0}><summary className="cursor-pointer text-sm font-medium">Vende mais de um tipo de coisa? Separe por categoria</summary><p className="mt-1 text-sm text-ink-soft">Exemplo: a oficina que cobra o serviço no Anexo III e a peça no Anexo I.</p>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">{d.categories.map((c) => <Select key={c.id} label={c.name} value={f.splits[c.id] || ''} onChange={(e) => setF((x) => { const s = { ...x.splits }; if (e.target.value) s[c.id] = e.target.value; else delete s[c.id]; return { ...x, splits: s }; })}><option value="">Atividade principal</option>{annexKeys.map((k) => <option key={k} value={k}>{d.annexes[k]}</option>)}</Select>)}</div></details>}
        {company && <div className="mt-4 grid gap-3 sm:grid-cols-4"><Input label="ISS da cidade (%)" type="number" step="0.01" min="0" max="10" value={f.iss_pct} onChange={set('iss_pct')} />{f.regime !== 'simples' && <Input label="Dia de pagar o ISS" type="number" min="1" max="28" value={f.iss_day} onChange={set('iss_day')} hint="Veja no site da prefeitura" />}<Input label="ICMS médio (%)" type="number" step="0.01" min="0" max="40" value={f.icms_pct} onChange={set('icms_pct')} hint="Só para comparar regimes" /><Input label="Lucro sobre a receita (%)" type="number" step="0.1" min="0" max="100" value={f.profit_pct} onChange={set('profit_pct')} hint="Só para comparar regimes" /></div>}
      </Panel>}
      {f.regime && f.regime !== 'autonomo' && <Panel title="4. Quem recebe todo mês" subtitle="Sócios com pró-labore e funcionários registrados" actions={edit && <button type="button" className="btn-outline btn-sm" onClick={() => setF({ ...f, people: [...f.people, { name: '', kind: 'socio', gross: null }] })}><Plus className="h-4 w-4" aria-hidden="true" /> Pessoa</button>}>
        {!f.people.length ? <p className="text-sm text-ink-soft">Ninguém cadastrado. Sem pessoas, o contador não calcula INSS, FGTS nem o fator R.</p> : <ul className="space-y-3">{f.people.map((x, i) => <li key={i} className="grid items-end gap-3 sm:grid-cols-[1fr_12rem_11rem_auto]"><Input label="Nome" required value={x.name} onChange={(e) => person(i, 'name', e.target.value)} /><Select label="Tipo" value={x.kind} onChange={(e) => person(i, 'kind', e.target.value)}><option value="socio">Sócio (pró-labore)</option><option value="clt">Funcionário (CLT)</option></Select><MoneyInput label="Valor bruto" value={x.gross} onChange={(v) => person(i, 'gross', v)} />
          <button type="button" className="btn-ghost btn-icon text-danger" aria-label={`Tirar ${x.name || 'pessoa'}`} onClick={() => setF({ ...f, people: f.people.filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4" /></button></li>)}</ul>}</Panel>}
      <Panel title="5. Contador responsável" subtitle="Quem assina o balanço e confirma as decisões"><div className="grid gap-3 sm:grid-cols-3">{[['name', 'Nome'], ['crc', 'CRC'], ['email', 'E-mail']].map(([k, l]) => <Input key={k} label={l} value={f.accountant[k]} onChange={(e) => setF({ ...f, accountant: { ...f.accountant, [k]: e.target.value } })} />)}</div></Panel>
    </fieldset><InlineError error={err} />{edit && <SubmitButton className="btn-cta" loading={busy}>Salvar o perfil</SubmitButton>}</form>
  );
}
function Choice({ name, on, onPick, title, text }) {
  return <label className={cx('flex cursor-pointer items-start gap-2 rounded-app-sm border p-3 text-sm focus-within:ring-4 focus-within:ring-accent/40', on ? 'border-accent bg-accent/10' : 'border-line hover:bg-muted')}><input type="radio" name={name} className="mt-0.5" checked={on} onChange={onPick} /><span><span className="block font-semibold">{title}</span><span className="block text-xs text-ink-soft">{text}</span></span></label>;
}

export function Cnae() {
  const [q, setQ] = useState(''); const [r, setR] = useState(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const edit = useCanEdit(); const prof = useTax('/profile'); const { toast, confirm } = useUI(); const p = prof.data?.profile;
  useEffect(() => { if (q.trim().length < 2) { setR(null); setErr(''); return undefined; } let on = true; const t = setTimeout(async () => { setBusy(true); setErr(''); try { const x = await api.get(`/contador/cnae${qs({ q })}`); if (on) setR(x); } catch (e) { if (on) { setErr(errorMessage(e)); setR(null); } } finally { if (on) setBusy(false); } }, 350); return () => { on = false; clearTimeout(t); }; }, [q]);
  const use = async (c) => { if (!(await confirm({ title: 'Usar como atividade principal no CIFREN?', message: `${c.code}, ${c.desc}. O anexo continua ${prof.data.annexes[p.annex] || 'sem escolha'}. Isto não muda o cadastro na Receita nem na Junta.`, confirmText: 'Usar' }))) return; try { await api.put(`/contador/profile${qs({ company_id: prof.companyId })}`, { ...p, cnae: c.code, cnae_desc: c.desc }); toast('Atividade principal trocada no perfil.'); prof.reload(); } catch (e) { toast(errorMessage(e), 'error'); } };
  return (
    <TaxPage title="CNAE e atividades" icon={Search} subtitle="Escreva o que a empresa faz, do seu jeito. A lista é a oficial do IBGE.">
      <div className="space-y-4">
        <Input label="O que a empresa faz?" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Exemplo: salão de beleza, solda, 6203" autoComplete="off" />
        {p?.cnae && <p className="text-sm text-ink-soft">Atividade principal hoje: <strong>{p.cnae}</strong> {p.cnae_desc}</p>}
        <InlineError error={err} />{busy && <Loading label="Procurando…" className="py-4" />}
        {r && !busy && (!r.items.length ? <EmptyState className="card" icon={Search} title="Nada encontrado">Tente uma palavra só, como “cabeleireiro” ou “manutenção”.</EmptyState> : <ul className="card divide-y divide-line">{r.items.map((c) => <li key={c.code} className="flex flex-wrap items-start gap-3 p-4">
          <div className="min-w-0 flex-1 basis-72"><div className="text-sm font-semibold"><span className="tabular-nums">{c.code}</span> · {c.desc}</div>{c.match && <div className="text-xs text-ink-soft">Inclui: {c.match.toLowerCase()}</div>}<div className="mt-1 text-xs text-ink-faint">Anexo provável no Simples: {r.annexes[c.annex]}</div></div>
          {edit && p && <button type="button" className="btn-outline btn-sm" disabled={p.cnae === c.code} onClick={() => use(c)}>{p.cnae === c.code ? 'É a principal' : 'Usar no perfil'}</button>}</li>)}</ul>)}
        <Notice title="Antes de mudar o CNAE de verdade">O anexo mostrado é uma sugestão pela atividade. A lei do Simples tem exceções, e alguns CNAE pedem licença ou não entram no Simples. A mudança é feita na Junta Comercial, com o contador.</Notice>
      </div>
    </TaxPage>
  );
}

export function Folha() {
  const state = useTax('/payroll');
  return (
    <TaxPage state={state} title="Folha e pró-labore" icon={Coins} subtitle="Quanto cada pessoa recebe e quanto vai para o governo, por mês." actions={<More to="/contador/perfil">Mudar pessoas e valores</More>}>
      {(d) => (!d.rows.length ? <EmptyState className="card" icon={Coins} title="Ninguém na folha">Cadastre sócios e funcionários no perfil da empresa.</EmptyState> : <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Num label="Bruto do mês" value={money(d.gross)} /><Num label="Líquido para as pessoas" value={money(d.net)} tone="positive" /><Num label="Descontado (INSS e IR)" value={money(d.withheld)} sub="Vai na guia da DCTFWeb" /><Num label="FGTS" value={money(d.fgts)} sub="8% dos salários, pago pela empresa" /></div>
        <div className="card overflow-x-auto"><table className="table-clean min-w-[640px]"><thead><tr><th>Pessoa</th>{['Bruto', 'INSS', 'Imposto de renda', 'Líquido', 'FGTS'].map((h) => <th key={h} className="!text-right">{h}</th>)}</tr></thead><tbody>{d.rows.map((r, i) => <tr key={i}><td><div className="font-medium">{r.name}</div><div className="text-xs text-ink-faint">{r.kind === 'socio' ? 'Pró-labore' : 'CLT'}</div></td>{[r.gross, -r.inss, -r.ir, r.net, r.fgts].map((v, j) => <td key={j} className={cx('whitespace-nowrap text-right tabular-nums', j === 3 && 'font-semibold')}>{money(v)}</td>)}</tr>)}</tbody></table></div>
        <Notice tone={d.review ? 'warn' : 'info'} title={d.review ? `Tabela de ${d.table_year}: a do ano novo ainda não está no CIFREN` : `Tabelas de ${d.table_year}`}>A conta não inclui 13º, férias, horas extras, faltas, dependentes nem benefícios. A folha oficial é fechada no eSocial.</Notice>
      </div>)}
    </TaxPage>
  );
}

const KINDS = { cnd_federal: 'Certidão federal (CND)', cnd_estadual: 'Certidão estadual', cnd_municipal: 'Certidão municipal', crf_fgts: 'Regularidade do FGTS (CRF)', cndt: 'Certidão trabalhista (CNDT)', alvara: 'Alvará de funcionamento', avcb: 'Bombeiros (AVCB ou CLCB)', licenca_sanitaria: 'Licença sanitária', licenca_ambiental: 'Licença ambiental', certificado_digital: 'Certificado digital', procuracao: 'Procuração eletrônica', outro: 'Outro' };
const LINKS = { cnd_federal: 'https://servicos.receitafederal.gov.br/servico/certidoes/', crf_fgts: 'https://consulta-crf.caixa.gov.br/', cndt: 'https://cndt-certidao.tst.jus.br/' };
export function Documentos() {
  const state = useTax('/papers'); const edit = useCanEdit(); const [m, setM] = useState(null); const { toast, confirm } = useUI(); const have = new Set((state.data?.items || []).map((i) => i.kind)); const basics = ['cnd_federal', 'crf_fgts', 'cndt', 'cnd_municipal', 'alvara', 'certificado_digital'].filter((k) => !have.has(k));
  const del = async (i) => { if (!(await confirm({ title: 'Apagar este documento?', message: i.name, confirmText: 'Apagar', danger: true }))) return; try { await api.del(`/contador/papers/${i.id}`); state.reload(); } catch (e) { toast(errorMessage(e), 'error'); } };
  const badge = (d) => { const n = daysUntil(d); return n == null ? <Badge>Sem validade</Badge> : n < 0 ? <Badge tone="danger">Vencido há {plural(-n, 'dia', 'dias')}</Badge> : n <= 30 ? <Badge tone="warn">Vence em {plural(n, 'dia', 'dias')}</Badge> : <Badge tone="positive">Em dia</Badge>; };
  return (
    <TaxPage state={state} title="Certidões e licenças" icon={FileBadge} subtitle="O aviso chega 30 dias antes de vencer." actions={edit && <button type="button" className="btn-primary" onClick={() => setM({ kind: 'cnd_federal', name: KINDS.cnd_federal, number: '', expires_on: '', notes: '' })}><Plus className="h-4 w-4" aria-hidden="true" /> Documento</button>}>
      {(d) => <div className="space-y-4">
        {d.items.length > 0 && <ul className="card divide-y divide-line">{d.items.map((i) => <li key={i.id} className="flex flex-wrap items-center gap-3 px-4 py-3"><div className="min-w-0 flex-1 basis-56"><div className="text-sm font-medium">{i.name}</div><div className="text-xs text-ink-faint">{[i.name !== KINDS[i.kind] && KINDS[i.kind], i.number && `nº ${i.number}`, i.expires_on && `Validade: ${date(i.expires_on)}`].filter(Boolean).join(' · ')}</div>{i.notes && <div className="text-xs text-ink-soft">{i.notes}</div>}</div>{badge(i.expires_on)}
          {LINKS[i.kind] && <a className="text-sm font-medium text-positive hover:underline" href={LINKS[i.kind]} target="_blank" rel="noopener noreferrer">Renovar</a>}{edit && <span><button type="button" className="btn-ghost btn-icon" aria-label={`Editar ${i.name}`} onClick={() => setM({ ...i, expires_on: i.expires_on || '' })}><Pencil className="h-4 w-4" /></button><button type="button" className="btn-ghost btn-icon" aria-label={`Apagar ${i.name}`} onClick={() => del(i)}><Trash2 className="h-4 w-4" /></button></span>}</li>)}</ul>}
        {basics.length > 0 && <Panel title="Ainda não cadastrados" subtitle="Os mais pedidos por banco, cliente grande e licitação"><ul className="divide-y divide-line">{basics.map((k) => <li key={k} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"><span>{KINDS[k]}</span><span className="flex items-center gap-3">{LINKS[k] && <a className="font-medium text-positive hover:underline" href={LINKS[k]} target="_blank" rel="noopener noreferrer">Emitir no site oficial</a>}{edit && <button type="button" className="btn-outline btn-sm" onClick={() => setM({ kind: k, name: KINDS[k], number: '', expires_on: '', notes: '' })}>Cadastrar</button>}</span></li>)}</ul></Panel>}
        {m && <PaperModal m={m} companyId={state.companyId} onClose={() => setM(null)} onDone={state.reload} />}
      </div>}
    </TaxPage>
  );
}
function PaperModal({ m, companyId, onClose, onDone }) {
  const [f, setF] = useState(m); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const { toast } = useUI(); const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async () => { setBusy(true); setErr(''); try { const b = { ...f, expires_on: f.expires_on || null }; if (m.id) await api.put(`/contador/papers/${m.id}`, b); else await api.post(`/contador/papers${qs({ company_id: companyId })}`, b); toast('Documento salvo.'); await onDone(); onClose(); } catch (e) { setErr(errorMessage(e)); } finally { setBusy(false); } };
  return <Modal open onClose={onClose} title={m.id ? 'Editar documento' : 'Novo documento'} onSubmit={save} footer={<><button type="button" className="btn-outline" onClick={onClose}>Voltar</button><SubmitButton loading={busy}>Salvar</SubmitButton></>}><div className="grid gap-3 sm:grid-cols-2">
    <Select label="Tipo" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value, name: !f.name || Object.values(KINDS).includes(f.name) ? KINDS[e.target.value] : f.name })}>{Object.entries(KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select><Input label="Nome" required value={f.name} onChange={set('name')} maxLength={120} /><Input label="Número" value={f.number} onChange={set('number')} maxLength={80} /><Input label="Validade" type="date" value={f.expires_on} onChange={set('expires_on')} /><Textarea className="sm:col-span-2" label="Observação" value={f.notes} onChange={set('notes')} maxLength={500} hint="Nunca escreva senha aqui" /></div><div className="mt-3"><InlineError error={err} /></div></Modal>;
}
