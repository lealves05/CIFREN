import { useAuth } from '../../context/AuthContext';

/** Regra de visão. null = todas; lista = só as marcadas (o resto nem aparece para a pessoa). */
export default function CompanyAccess({ value, onChange, error }) {
  const { companies, me } = useAuth();
  if (companies.length <= 1 && !me?.company_scope) return null;
  const all = value == null; const set = new Set(value || []); const limited = !!me?.company_scope; // quem é limitado não pode dar "todas"
  const toggle = (id) => { const s = new Set(set); if (s.has(id)) s.delete(id); else s.add(id); onChange([...s]); };
  return (
    <fieldset>
      <legend className="label">Quais empresas esta pessoa vê</legend>
      <div className="space-y-2 rounded-app-sm border border-line p-3">
        {!limited && <label className="flex items-center gap-2 text-sm"><input type="radio" name="emp-acc" checked={!all} onChange={() => all && onChange([])} className="h-4 w-4 accent-[rgb(var(--accent))]" /> Só as que eu marcar</label>}
        {!all && (
          <div className={limited ? 'space-y-1.5' : 'ml-6 space-y-1.5 border-l border-line pl-3'}>
            {companies.map((c) => (
              <label key={c.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={set.has(c.id)} onChange={() => toggle(c.id)} className="h-4 w-4 accent-[rgb(var(--accent))]" /> {c.name}
              </label>
            ))}
          </div>
        )}
        {!limited && <label className="flex items-center gap-2 text-sm"><input type="radio" name="emp-acc" checked={all} onChange={() => onChange(null)} className="h-4 w-4 accent-[rgb(var(--accent))]" /> Todas, inclusive as que forem criadas depois</label>}
      </div>
      {error ? <p className="mt-1 text-xs text-danger" role="alert">{error}</p> : <p className="mt-1 text-xs text-ink-faint">{all ? 'Vê e administra o grupo inteiro. Use para sócios e para você.' : 'As outras empresas não aparecem: nem contas, nem clientes, nem pessoas, nem relatórios.'}</p>}
    </fieldset>
  );
}
