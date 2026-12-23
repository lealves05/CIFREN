import { useAuth } from '../../context/AuthContext';

/** De quais empresas é este cadastro. Só aparece para quem cuida de mais de uma. */
export default function CompanyIds({ value, onChange, emptyHint }) {
  const { companies } = useAuth(); if (companies.length <= 1) return null; const set = new Set(value || []);
  const toggle = (id) => { const s = new Set(set); if (s.has(id)) s.delete(id); else s.add(id); onChange(s.size ? [...s] : null); };
  return (
    <fieldset><legend className="label">Empresas que usam este cadastro</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-2 rounded-app-sm border border-line p-3">{companies.map((c) => <label key={c.id} className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-[rgb(var(--accent))]" checked={set.has(c.id)} onChange={() => toggle(c.id)} /> {c.name}</label>)}</div>
      {!set.size && <p className="mt-1 text-xs text-ink-faint">{emptyHint}</p>}
    </fieldset>
  );
}
