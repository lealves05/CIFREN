// Regra de visão por empresa. O login define quais empresas a pessoa enxerga; orgTx() leva isso ao banco (app.company_ids)
// e as políticas da migração 012 escondem o resto. Se uma tela esquecer o filtro, a outra empresa continua invisível.
import { AsyncLocalStorage } from 'node:async_hooks';

const store = new AsyncLocalStorage();
const NONE = '00000000-0000-0000-0000-000000000000'; // lista vazia = nenhuma empresa (nunca "todas")
/** ids = null: sem limite (dono do grupo e rotinas do sistema). */
export const runScoped = (ids, fn) => store.run({ ids }, fn);
export const scopeSetting = () => { const ids = store.getStore()?.ids; return ids == null ? '' : ids.length ? ids.join(',') : NONE; };
