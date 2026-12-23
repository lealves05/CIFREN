import { useEffect, useState } from 'react';
import { readPref, writePref } from './storage';

const KEY = 'cifren.tema'; const EVT = 'cifren:tema';
const system = () => (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
export const currentTheme = () => { const p = readPref(KEY); return p === 'dark' || p === 'light' ? p : system(); };
const apply = (t = currentTheme()) => { document.documentElement.dataset.theme = t; };
apply(); // antes do primeiro desenho da tela
// sem escolha feita, acompanha o aparelho; ao imprimir, sempre claro
window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => { apply(); window.dispatchEvent(new Event(EVT)); });
window.addEventListener('beforeprint', () => apply('light')); window.addEventListener('afterprint', () => apply());

export function useTheme() {
  const [t, setT] = useState(currentTheme);
  useEffect(() => { const h = () => setT(currentTheme()); window.addEventListener(EVT, h); return () => window.removeEventListener(EVT, h); }, []);
  return [t, (v) => { writePref(KEY, v); apply(v); window.dispatchEvent(new Event(EVT)); }];
}
