// Nome que cada pessoa vê no topo e nos e-mails. O nome da organização costuma ser o da primeira empresa, então quem tem
// visão limitada lê o nome das empresas DELE, nunca o do grupo.
import { orgTx } from '../db.js';
import { runScoped } from '../scope.js';

export async function orgLabel(orgId, companyIds, orgName) {
  if (companyIds == null) return orgName;
  const rows = await runScoped(companyIds, () => orgTx(orgId, (db) => db.all('select coalesce(trade_name, name) as name from companies where active order by name')));
  return rows.length === 0 ? 'Sem empresa ativa' : rows.length <= 2 ? rows.map((r) => r.name).join(' e ') : `${rows.length} empresas`;
}
