// Imposto de renda da pessoa física: informes, deduções e a conta da declaração (completa × simplificada). Só quem participa do espaço enxerga.
import { Router } from 'express';
import { z } from 'zod';
import { personalTx } from '../db.js';
import { parse, notFound, forbidden, uuidParam, today, round2 } from '../util.js';
import { irpf } from '../lib/tax.js';

export const personalTax = Router();
async function role(db, id, write) {
  const m = await db.one('select role from personal_space_members where space_id=$1 and user_id=$2 and not pending', [uuidParam(id), db.userId]); if (!m) throw notFound('Espaço não encontrado.');
  if (write && m.role === 'visualizador') throw forbidden('Seu acesso a este espaço é somente leitura.'); return m.role;
}
const KINDS = ['renda', 'inss', 'irrf', 'saude', 'educacao', 'dependente', 'pensao', 'isento', 'bem', 'divida'];
const schema = z.object({ year: z.coerce.number().int().min(2020).max(2100), kind: z.enum(KINDS), description: z.string().trim().min(1, 'informe a descrição').max(160), person: z.string().trim().max(80).optional().nullable().transform((v) => v || null),
  amount: z.coerce.number().finite().min(0).max(1e11).default(0).transform(round2), has_receipt: z.boolean().default(false) });
const log = (db, id, req, action, summary) => db.query('insert into personal_audit (space_id, user_id, user_name, action, summary) values ($1,$2,$3,$4,$5)', [id, req.user.id, req.user.name, action, summary]);
personalTax.get('/spaces/:id/ir', async (req, res) => {
  const year = Math.min(2100, Math.max(2020, Number(req.query.year) || Number(today().slice(0, 4))));
  res.json(await personalTx(req.user.id, async (db) => {
    const r = await role(db, req.params.id); const items = (await db.all('select id, kind, description, person, amount, has_receipt from personal_tax_items where space_id=$1 and year=$2 order by kind, created_at', [req.params.id, year])).map((i) => ({ ...i, amount: Number(i.amount) }));
    const sum = (k) => round2(items.filter((i) => i.kind === k).reduce((a, i) => a + i.amount, 0));
    // educação tem teto por pessoa: soma por pessoa antes de limitar
    const edu = Object.values(items.filter((i) => i.kind === 'educacao').reduce((a, i) => { const k = (i.person || 'titular').toLowerCase(); a[k] = (a[k] || 0) + i.amount; return a; }, {}));
    const input = { taxable: sum('renda'), inss: sum('inss'), withheld: sum('irrf'), health: sum('saude'), education: edu, dependents: items.filter((i) => i.kind === 'dependente').length, alimony: sum('pensao'), year };
    return { year, role: r, items, result: irpf(input), missing_receipts: items.filter((i) => ['saude', 'educacao', 'pensao', 'inss', 'irrf', 'renda'].includes(i.kind) && !i.has_receipt).length };
  }));
});
personalTax.post('/spaces/:id/ir', async (req, res) => {
  const d = parse(schema, req.body);
  res.status(201).json(await personalTx(req.user.id, async (db) => { await role(db, req.params.id, true);
    const r = await db.one('insert into personal_tax_items (space_id, year, kind, description, person, amount, has_receipt) values ($1,$2,$3,$4,$5,$6,$7) returning id', [req.params.id, d.year, d.kind, d.description, d.person, d.amount, d.has_receipt]); await log(db, req.params.id, req, 'ir.criado', d.description); return r; }));
});
personalTax.put('/spaces/:id/ir/:item', async (req, res) => {
  const d = parse(schema, req.body);
  await personalTx(req.user.id, async (db) => { await role(db, req.params.id, true);
    const r = await db.one('update personal_tax_items set year=$3, kind=$4, description=$5, person=$6, amount=$7, has_receipt=$8 where id=$1 and space_id=$2 returning id', [uuidParam(req.params.item), req.params.id, d.year, d.kind, d.description, d.person, d.amount, d.has_receipt]); if (!r) throw notFound(); await log(db, req.params.id, req, 'ir.alterado', d.description); });
  res.json({ ok: true });
});
personalTax.delete('/spaces/:id/ir/:item', async (req, res) => {
  await personalTx(req.user.id, async (db) => { await role(db, req.params.id, true); const r = await db.one('delete from personal_tax_items where id=$1 and space_id=$2 returning description', [uuidParam(req.params.item), req.params.id]); if (!r) throw notFound(); await log(db, req.params.id, req, 'ir.apagado', r.description); });
  res.json({ ok: true });
});
