import { Wallet, Target, Repeat, Users2, LayoutDashboard, ListOrdered, PieChart, Landmark } from 'lucide-react';

/** Seções das finanças pessoais: as mesmas no menu lateral e nas abas. */
export const PERSONAL_TABS = [
  { value: 'painel', label: 'Painel', icon: LayoutDashboard },
  { value: 'lancamentos', label: 'Lançamentos', icon: ListOrdered },
  { value: 'imposto', label: 'Imposto de renda', icon: Landmark },
  { value: 'contas', label: 'Contas e categorias', icon: Wallet },
  { value: 'orcamentos', label: 'Orçamentos', icon: PieChart },
  { value: 'metas', label: 'Metas', icon: Target },
  { value: 'recorrentes', label: 'Recorrentes', icon: Repeat },
  { value: 'compartilhar', label: 'Compartilhar', icon: Users2 },
];
