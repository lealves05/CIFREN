import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import { Building2, Calculator } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { api, qs } from '../../lib/api';
import { useAsync } from '../../lib/useAsync';
import { P } from '../../lib/permissions';
import { money, date, plural } from '../../lib/format';
import { PageHeader, Loading, ErrorState, EmptyState, Badge, cx } from '../../components/ui';

/** Dados do Contador para a empresa do filtro. */
export function useTax(path, extra = {}, deps = []) {
  const { companyId } = useAuth();
  return { companyId, ...useAsync(() => api.get(`/contador${path}${qs({ company_id: companyId, ...extra })}`), [companyId, path, ...deps]) };
}
export const useCanEdit = () => useAuth().can(P.taxManage);

/** Carregando, erro, escolha da empresa e falta de perfil: o mesmo tratamento em todas as telas. */
export function TaxPage({ title, subtitle, icon, actions, state, children }) {
  const { companies, setCompanyId } = useAuth(); const edit = useCanEdit(); const { data, error, loading, reload } = state || {}; const code = error?.code;
  let body = children;
  if (state && code === 'COMPANY_REQUIRED') body = (
    <EmptyState className="card" icon={Building2} title="Qual empresa você quer ver?">
      <p className="mb-3">O contador cuida de uma empresa por vez.</p>
      <div className="flex flex-wrap justify-center gap-2">{companies.map((c) => <button key={c.id} type="button" className="btn-outline" onClick={() => setCompanyId(c.id)}>{c.name}</button>)}</div>
    </EmptyState>);
  else if (state && code === 'PROFILE_REQUIRED') body = <NoProfile edit={edit} />;
  else if (state && error) body = <ErrorState error={error} onRetry={reload} className="card" />;
  else if (state && loading && !data) body = <Loading />;
  else body = [children].flat().map((c, i) => <Fragment key={i}>{typeof c === 'function' ? c(data) : c}</Fragment>);
  return <div>{title && <PageHeader title={title} subtitle={subtitle} icon={icon} actions={!error && actions} />}{body}</div>;
}
export const NoProfile = ({ edit }) => (
  <EmptyState className="card" icon={Calculator} title="Conte como é a sua empresa" action={edit && <Link className="btn-cta" to="/contador/perfil">Preencher o perfil</Link>}>
    {edit ? 'Leva uns 3 minutos. Com o regime, a atividade e as pessoas, o contador monta as guias e os prazos sozinho.' : 'O perfil fiscal ainda não foi preenchido. Peça para quem cuida do financeiro.'}
  </EmptyState>
);

const ST = { paga: ['positive', 'Paga'], entregue: ['positive', 'Entregue'], aprovada: ['brand', 'Aprovada, falta pagar'], sem_valor: ['neutral', 'Sem valor no mês'] };
export function ItemBadge({ i }) {
  if (i.overdue) return <Badge tone="danger">{i.status === 'aprovada' ? 'Aprovada, pague já' : <>Atrasada {plural(-i.days, 'dia', 'dias')}</>}</Badge>;
  if (i.approval_status === 'pendente') return <Badge tone="warn">Aguarda aprovação</Badge>;
  if (ST[i.status]) return <Badge tone={ST[i.status][0]}>{ST[i.status][1]}</Badge>;
  if (i.estimate) return <Badge tone="neutral">{i.type === 'guia' ? 'Prévia, mês aberto' : 'Abre no dia 1º'}</Badge>;
  return <Badge tone="warn">{i.type === 'guia' ? 'Conferir e aprovar' : 'Entregar'}</Badge>;
}
export const itemValue = (i) => (i.type === 'declaracao' ? 'sem custo' : i.amount == null ? 'a informar' : money(i.amount));
export const whenDue = (i) => (i.days === 0 ? 'hoje' : i.days === 1 ? 'amanhã' : date(i.due_date));

/** Cartão de número. */
export function Num({ label, value, sub, tone, to }) {
  const t = { danger: 'text-danger', positive: 'text-positive', warn: 'text-warn' }[tone];
  const inner = <><div className="text-xs text-ink-faint">{label}</div><div className={cx('mt-1 text-xl font-semibold tabular-nums sm:text-2xl', t)}>{value}</div>{sub && <div className="mt-0.5 text-xs text-ink-soft">{sub}</div>}</>;
  return to ? <Link to={to} className="card block min-w-0 p-4 hover:bg-muted">{inner}</Link> : <div className="card min-w-0 p-4">{inner}</div>;
}
export const More = ({ to, children }) => <Link to={to} className="text-sm font-medium text-positive hover:underline">{children}</Link>;

/** Barra horizontal com valor escrito. */
export function HBar({ label, sub, value, max, strong, color = 'var(--chart-1)' }) {
  return (
    <div className="grid gap-x-4 gap-y-1 py-2.5 sm:grid-cols-[minmax(0,14rem)_1fr_7.5rem] sm:items-center">
      <div className="min-w-0"><div className={cx('text-sm', strong ? 'font-semibold' : 'font-medium')}>{label}</div>{sub && <div className="text-xs text-ink-faint">{sub}</div>}</div>
      <div className="h-3 rounded-r bg-muted" aria-hidden="true"><div className="h-full rounded-r" style={{ width: `${max > 0 ? Math.max(1, (value / max) * 100) : 0}%`, background: `rgb(${color})` }} /></div>
      <div className="text-sm font-semibold tabular-nums sm:text-right">{money(value)}</div>
    </div>
  );
}
