import { Link } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Calculator, ChartColumn, UsersRound, MessageSquare } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { P } from '../../lib/permissions';
import { money, moneyCompact, monthShort, monthLong, pct, date, dateTime, plural } from '../../lib/format';
import { Badge, EmptyState, cx } from '../../components/ui';
import { Panel, Notice } from '../../components/kit';
import { TaxPage, NoProfile, useTax, useCanEdit, ItemBadge, itemValue, whenDue, Num, More, HBar } from './shared';

const hello = () => { const h = new Date().getHours(); return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite'; };
const TONE = { ok: ['positive', 'Em dia'], warn: ['warn', 'Conferir'], danger: ['danger', 'Resolver'], off: ['neutral', 'Aguardando'] };

/** Meu contador: o que fazer hoje, em uma tela. */
export function Home() {
  const state = useTax(''); const edit = useCanEdit(); const { user } = useAuth(); const d = state.data;
  if (d && !d.profile) return <TaxPage title="Meu contador" icon={Calculator}><NoProfile edit={edit} /></TaxPage>;
  const name = user?.name?.split(' ')[0]; const late = d?.late.length || 0; const soon = d?.soon.length || 0;
  const status = !d ? '' : late ? `Há ${plural(late, 'item atrasado', 'itens atrasados')}.` : soon ? `${plural(soon, 'prazo chega', 'prazos chegam')} nos próximos 10 dias.` : 'Nenhum prazo atrasado.';
  return (
    <TaxPage state={state} title={`${hello()}, ${name}. ${status}`} subtitle={d ? [d.company.name, d.regime_label, d.profile.city && `${d.profile.city}/${d.profile.uf || ''}`].filter(Boolean).join(' · ') : ''}
      actions={<Link to="/assistente" className="btn-primary"><MessageSquare className="h-4 w-4" aria-hidden="true" /> Perguntar ao contador</Link>}>
      {() => <HomeBody d={d} late={late} />}
    </TaxPage>
  );
}
function HomeBody({ d, late }) {
  const r = d.revenue; const used = r.limit ? r.rbt12 / r.limit : null; const first = d.late[0] || d.papers_warning[0];
  return (
    <div className="space-y-4">
      {late > 0 && <Notice tone="danger" title={`${first.title} venceu em ${date(first.due_date)}`} action={<Link to={`/contador/guias?id=${first.id}`} className="btn-danger btn-sm">Ver como resolver</Link>}>
        {d.fine_total > 0 ? `${late > 1 ? 'Somando todos os atrasados, a' : 'A'} multa estimada até hoje é de ${money(d.fine_total)}, fora os juros. Quanto antes pagar, menor ela fica.` : first.late}</Notice>}
      {!late && d.papers_warning.length > 0 && <Notice tone="warn" title={`${d.papers_warning[0].name}: vence em ${date(d.papers_warning[0].expires_on)}`} action={<Link to="/contador/documentos" className="btn-outline btn-sm">Ver documentos</Link>} />}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Num label="Separe para impostos (30 dias)" value={money(d.open_total)} sub="Guias em aberto" to="/contador/guias" />
        <Num label="Receita deste mês" value={money(r.current)} sub={`Mês passado: ${money(r.previous)}`} to="/contador/regime" />
        {used != null ? <Num label={`Limite do ${d.regime_label} usado`} value={pct(used * 100)} sub={`${moneyCompact(r.rbt12)} de ${moneyCompact(r.limit)} em 12 meses`} tone={used > 0.9 ? 'danger' : used > 0.75 ? 'warn' : undefined} /> : <Num label="Receita em 12 meses" value={money(r.rbt12)} />}
        {d.fator_r ? <Num label="Fator R (mínimo 28%)" value={d.fator_r.value == null ? 'sem dados' : pct(d.fator_r.value * 100)} sub={d.fator_r.ok ? 'Imposto na tabela mais barata' : 'Imposto na tabela mais cara'} tone={d.fator_r.ok ? 'positive' : 'warn'} to="/contador/regime" /> : <Num label="Impostos pagos no ano" value={money(d.taxes_paid_year)} />}
      </div>
      <div className="grid gap-4 lg:grid-cols-[3fr_2fr]">
        <Panel title="Próximos prazos" actions={<More to="/contador/guias">Ver todos</More>} bodyClass="p-0">
          {!d.next.length ? <EmptyState title="Nada para os próximos dias" /> : <ul className="divide-y divide-line">{d.next.map((i) => (
            <li key={i.id}><Link to={`/contador/guias?id=${i.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-muted">
              <span className="min-w-0 flex-1 basis-48"><span className="block text-sm font-medium">{i.title}</span><span className="block text-xs text-ink-faint">Vence {whenDue(i)}</span></span>
              <span className="text-sm font-semibold tabular-nums">{itemValue(i)}</span><ItemBadge i={i} /></Link></li>))}</ul>}
        </Panel>
        <Panel title="De onde veio a receita" subtitle="Últimos 12 meses" actions={<More to="/contador/fontes">Fontes</More>}>
          {!r.by_source.length ? <p className="text-sm text-ink-soft">Nenhuma receita lançada. Lance em Contas a receber, ligue um sistema LORLER ou informe os meses em Regime tributário.</p>
            : <dl className="divide-y divide-line">{r.by_source.map((s) => <div key={s.source} className="flex justify-between gap-3 py-2 text-sm"><dt>{s.label === 'CIFREN' ? 'Lançado no CIFREN' : s.label}</dt><dd className="font-semibold tabular-nums">{money(s.total)}</dd></div>)}</dl>}
        </Panel>
      </div>
      <Panel title="Sua equipe" actions={<More to="/contador/equipe">Conhecer a equipe</More>}><Team list={d.team} compact /></Panel>
    </div>
  );
}
function Team({ list, compact }) {
  return <ul className={cx('grid gap-3', compact ? 'sm:grid-cols-2 lg:grid-cols-3' : 'md:grid-cols-2')}>{list.map((t) => (
    <li key={t.key}><Link to={t.to} className="block h-full rounded-app-sm border border-line p-3 hover:bg-muted">
      <span className="flex items-center justify-between gap-2"><span className="text-sm font-semibold">{t.name}</span><Badge tone={TONE[t.status][0]}>{TONE[t.status][1]}</Badge></span>
      {!compact && <span className="block text-xs text-ink-faint">{t.role}</span>}<span className="mt-1 block text-sm text-ink-soft">{t.text}</span></Link></li>))}</ul>;
}
const DOES = { fiscal: 'Calcula os impostos do mês, monta as declarações e avisa 10, 3 e 1 dia antes.', folha: 'Calcula INSS, imposto de renda e FGTS de cada pessoa.', contabil: 'Monta DRE, balanço gerencial e relação de faturamento com o que está lançado.', tributario: 'Compara os regimes, cuida do fator R e dos limites de receita.', societario: 'Controla a validade de certidões, alvarás, licenças e certificado digital.', legislacao: 'Consulta o Diário Oficial da União e separa o que fala de imposto e folha.' };
export function Equipe() {
  const state = useTax('');
  return (
    <TaxPage state={state} title="Equipe de contadores" icon={UsersRound} subtitle="Cada especialista confere uma parte da empresa, todos os dias.">
      {(d) => (!d.profile ? <NoProfile edit /> : <div className="space-y-4">
        <ul className="grid gap-4 md:grid-cols-2">{d.team.map((t) => <li key={t.key} className="card p-4">
          <div className="flex items-start justify-between gap-3"><div><h2 className="font-semibold">{t.name}</h2><p className="text-xs text-ink-faint">{t.role}</p></div><Badge tone={TONE[t.status][0]}>{TONE[t.status][1]}</Badge></div>
          <p className="mt-2 text-sm text-ink-soft">{DOES[t.key]}</p><p className="mt-2 text-sm font-medium">{t.text}</p><div className="mt-2"><More to={t.to}>Abrir</More></div></li>)}</ul>
        <Notice title={d.profile.accountant?.name ? `Contador responsável: ${d.profile.accountant.name}${d.profile.accountant.crc ? ` (CRC ${d.profile.accountant.crc})` : ''}` : 'Falta o contador com CRC'} action={!d.profile.accountant?.name && <Link to="/contador/perfil" className="btn-outline btn-sm">Informar o contador</Link>}>
          A equipe do CIFREN são rotinas que calculam, conferem e avisam. Balanço oficial, escrituração e troca de regime precisam de um contador com registro ativo.</Notice>
      </div>)}
    </TaxPage>
  );
}

function Tip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  return <div className="card px-3 py-2 text-xs"><div className="font-semibold">{monthLong(label)}</div>{payload.map((p) => <div key={p.dataKey} className="flex justify-between gap-4 tabular-nums"><span>{p.name}</span><strong>{money(p.value)}</strong></div>)}</div>;
}
export function Painel() {
  const { can } = useAuth(); const full = can(P.dre, P.reportsView); const home = useTax(''); const st = useTax(full ? '/statements' : '/sources');
  const d = home.data; const s = full ? st.data : null;
  const months = d ? d.revenue.months.map((m) => { const r = s?.results?.find((x) => x.month === m.month); return { month: m.month, receita: m.total, gastos: r ? Math.max(0, -(r.taxes + r.costs)) : null }; }) : [];
  const cost = s ? [['Impostos sobre a venda', s.results.reduce((a, r) => a - r.taxes, 0)], ['Custos e despesas', s.results.reduce((a, r) => a - r.costs, 0)]] : [];
  return (
    <TaxPage state={home} title="Painel da empresa" icon={ChartColumn} subtitle="Receita, gastos e impostos com o que está lançado até agora.">
      {() => (!d.profile ? <NoProfile edit /> : <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Num label="Receita no ano" value={money(d.revenue.year)} sub={`12 meses: ${money(d.revenue.rbt12)}`} />
          {s && <Num label="Resultado no ano" value={money(s.dre_total.result)} tone={s.dre_total.result < 0 ? 'danger' : 'positive'} sub={s.dre_total.revenue > 0 ? `${pct((s.dre_total.result / s.dre_total.revenue) * 100)} da receita lançada` : 'Sem receita lançada'} to="/relatorios/dre" />}
          {s && <Num label="Dinheiro hoje" value={money(s.balance.assets[0].value)} sub="Caixa e bancos" />}
          <Num label="Alíquota do mês" value={d.effective == null || d.profile.regime !== 'simples' ? 'não se aplica' : pct(d.effective * 100, 2)} sub="Do Simples, sobre a receita" />
        </div>
        <Panel title="Receita e gastos por mês" actions={full && <More to="/relatorios/dre">Abrir a DRE</More>}>
          <div className="h-72 text-ink-faint" aria-hidden="true"><ResponsiveContainer width="100%" height="100%"><BarChart data={months} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barGap={2}>
            <CartesianGrid stroke="currentColor" strokeOpacity={0.15} vertical={false} /><XAxis dataKey="month" tickFormatter={monthShort} tick={{ fontSize: 11, fill: 'currentColor' }} tickLine={false} axisLine={false} />
            <YAxis tickFormatter={moneyCompact} tick={{ fontSize: 11, fill: 'currentColor' }} tickLine={false} axisLine={false} width={72} /><Tooltip content={<Tip />} cursor={{ fill: 'currentColor', fillOpacity: 0.06 }} />
            {s && <Legend wrapperStyle={{ fontSize: 12 }} formatter={(v) => <span className="text-ink-soft">{v}</span>} />}
            <Bar dataKey="receita" name="Receita" fill="rgb(var(--chart-1))" radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />{s && <Bar dataKey="gastos" name="Gastos e impostos" fill="rgb(var(--chart-2))" radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />}
          </BarChart></ResponsiveContainer></div>
          <details className="mt-3 text-sm"><summary className="cursor-pointer text-ink-soft">Ver em tabela</summary><div className="overflow-x-auto"><table className="table-clean mt-2"><thead><tr><th>Mês</th><th className="!text-right">Receita</th>{s && <th className="!text-right">Gastos</th>}</tr></thead>
            <tbody>{months.map((m) => <tr key={m.month}><td>{monthShort(m.month)}</td><td className="text-right tabular-nums">{money(m.receita)}</td>{s && <td className="text-right tabular-nums">{m.gastos == null ? 'outro ano' : money(m.gastos)}</td>}</tr>)}</tbody></table></div></details>
          <p className="mt-2 text-xs text-ink-faint">Gastos aparecem só para o ano atual. Contas que você já lançou para os próximos meses entram na DRE do ano.</p>
        </Panel>
        <div className="grid gap-4 lg:grid-cols-2">
          {s && <Panel title="Para onde foi o dinheiro no ano">{cost.every(([, v]) => v <= 0) ? <p className="text-sm text-ink-soft">Nenhum gasto lançado no ano.</p> : cost.map(([l, v]) => <HBar key={l} label={l} value={Math.max(0, v)} max={Math.max(...cost.map((c) => c[1]))} color="var(--chart-2)" />)}</Panel>}
          <Panel title="O que o painel está dizendo"><ul className="divide-y divide-line">{d.team.filter((t) => t.status !== 'ok').map((t) => <li key={t.key} className="flex items-start justify-between gap-3 py-2.5 text-sm"><span><strong>{t.name}.</strong> {t.text}</span><More to={t.to}>Abrir</More></li>)}
            {d.team.every((t) => t.status === 'ok') && <li className="py-2 text-sm">Nada pede a sua atenção agora.</li>}</ul>{d.radar.check && <p className="mt-2 text-xs text-ink-faint">Diário Oficial consultado em {dateTime(d.radar.check.checked_at)}.</p>}</Panel>
        </div>
      </div>)}
    </TaxPage>
  );
}
