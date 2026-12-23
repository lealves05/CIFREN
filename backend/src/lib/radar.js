// Radar da lei: lê a busca pública do Diário Oficial da União (seção 1, última semana) e guarda o que fala de imposto e folha.
// Sem senha e sem robô de login. Se o site do DOU falhar ou mudar, o estado aparece na tela "Fontes" (nunca finge que conferiu).
import { q, one } from '../db.js';

const SITE = 'https://www.in.gov.br';
export const TOPICS = [
  { key: 'simples', label: 'Simples e MEI', term: 'Simples Nacional', re: /simples nacional|cgsn|microempreendedor individual/i },
  { key: 'reforma', label: 'Reforma tributária', term: 'Contribuição sobre Bens e Serviços', re: /\bCBS\b|\bIBS\b|contribui[cç][aã]o (social )?sobre bens e servi[cç]os|imposto sobre bens e servi[cç]os/i },
  { key: 'folha', label: 'Folha e eSocial', term: 'eSocial', re: /esocial|fgts|dctfweb|contribui[cç][oõ]es previdenci[aá]rias/i },
  { key: 'renda', label: 'Imposto de renda', term: 'Imposto sobre a Renda', re: /imposto sobre a renda|irpf|irpj/i },
  { key: 'nota', label: 'Nota fiscal', term: 'Nota Fiscal de Serviço eletrônica', re: /nota fiscal|nfs-?e|nf-?e\b/i },
];
// atos que criam ou mudam regra; edital, extrato e portaria de pessoal ficam de fora
const ACTS = /^(lei|medida provis|decreto|resolu|instru|portaria|ato declarat|solu[cç][aã]o de|ajuste|conv[eê]nio|emenda|despacho)/i;
const ORGANS = /fazenda|receita|simples nacional|poder (executivo|legislativo)|presid[eê]ncia|trabalho|previd|empreendedorismo|gestor do ibs|confaz/i;
const plain = (h) => String(h || '').replace(/<[^>]*(>|$)/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();

export function parseDou(html) {
  const m = String(html).match(/BuscaDouPortlet_params"[^>]*>\s*(\{[\s\S]*?\})\s*<\/script>/);
  if (!m) throw new Error('A página do Diário Oficial mudou de formato.');
  const list = JSON.parse(m[1]).jsonArray || [];
  return list.map((x) => {
    const title = plain(x.title); const excerpt = plain(x.content).slice(0, 600); const organ = plain(x.hierarchyStr).slice(0, 200); const [d, mo, y] = String(x.pubDate).split('/');
    return { external_id: String(x.classPK || x.urlTitle), title: title.slice(0, 300), organ, act: plain(x.artType).slice(0, 60), published_on: `${y}-${mo}-${d}`,
      url: `${SITE}/web/dou/-/${encodeURI(String(x.urlTitle))}`, excerpt, topics: TOPICS.filter((t) => t.re.test(`${title} ${excerpt} ${organ}`)).map((t) => t.key) };
  }).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x.published_on) && ACTS.test(x.act || x.title) && ORGANS.test(x.organ));
}
const setCheck = (ok, message, found) => q(`insert into law_checks (source, checked_at, ok, message, found) values ('dou', now(), $1, $2, $3)
   on conflict (source) do update set checked_at=now(), ok=$1, message=$2, found=$3`, [ok, message, found]);

let running = null;
export function refreshRadar({ force = false, fetcher = fetch, everyH = 12 } = {}) { running ||= run({ force, fetcher, everyH }).finally(() => { running = null; }); return running; }
async function run({ force, fetcher, everyH }) {
  const last = await one("select checked_at, ok from law_checks where source='dou'");
  const wait = (last?.ok ? everyH : 1) * 3600000; // falhou: tenta de novo em 1 h
  if (!force && last?.checked_at && Date.now() - new Date(last.checked_at).getTime() < wait) return { skipped: true };
  let found = 0; const errors = [];
  for (const t of TOPICS) {
    try {
      const u = `${SITE}/consulta/-/buscar/dou?${new URLSearchParams({ q: `"${t.term}"`, s: 'do1', exactDate: last?.ok ? 'semana' : 'mes', sortType: '0' })}`;
      const r = await fetcher(u, { signal: AbortSignal.timeout(20000), headers: { accept: 'text/html', 'user-agent': 'CIFREN/1.0 (+https://cifren.lorler.com.br)' } });
      if (!r.ok) throw new Error(`o site respondeu ${r.status}`);
      for (const x of parseDou(await r.text())) {
        const topics = x.topics.length ? x.topics : [t.key];
        const ins = await one(`insert into law_updates (source, external_id, title, organ, act, published_on, url, excerpt, topics) values ('dou',$1,$2,$3,$4,$5,$6,$7,$8)
          on conflict (source, external_id) do nothing returning id`, [x.external_id, x.title, x.organ, x.act, x.published_on, x.url, x.excerpt, topics]);
        if (ins) found++;
      }
    } catch (e) { errors.push(`${t.label}: ${e.name === 'TimeoutError' ? 'o site demorou demais' : e.message}`); }
  }
  const ok = errors.length === 0;
  await setCheck(ok, ok ? null : errors.join('; ').slice(0, 400), found);
  return { ok, found, errors };
}
