// Assistente de Ajuda: chat flutuante para tirar dúvidas de uso do CIFREN, por TEXTO ou VOZ.
// Voz de entrada: ditado pelo microfone (Web Speech API). Voz de saída: lê a resposta em voz alta.
// Fala com /help/ask. Se a IA não estiver ligada, mostra um aviso amigável e aponta o Suporte.
import { useEffect, useRef, useState } from 'react';
import { Bot, Mic, MicOff, Send, Volume2, VolumeX, X, Loader2, MessageCircleQuestion } from 'lucide-react';
import { api } from '../lib/api';

const SR = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;
const TTS = typeof window !== 'undefined' && 'speechSynthesis' in window;

const SUGESTOES = [
  'Como lanço uma conta a pagar?',
  'Como dou baixa em um título?',
  'Como envio um documento?',
  'Como troco o tema do sistema?',
];

export default function HelpAssistant() {
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [speak, setSpeak] = useState(false);
  const [listening, setListening] = useState(false);
  const [err, setErr] = useState('');
  const recRef = useRef(null);
  const listRef = useRef(null);
  const autoSendRef = useRef(false);

  useEffect(() => { if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight; }, [msgs, busy]);
  useEffect(() => () => { try { recRef.current?.abort?.(); } catch { /* ok */ } try { if (TTS) window.speechSynthesis.cancel(); } catch { /* ok */ } }, []);

  const readAloud = (text) => {
    if (!TTS || !speak) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'pt-BR';
      const v = window.speechSynthesis.getVoices().find((x) => /pt(-|_)BR/i.test(x.lang)) || window.speechSynthesis.getVoices().find((x) => /^pt/i.test(x.lang));
      if (v) u.voice = v;
      window.speechSynthesis.speak(u);
    } catch { /* sem voz */ }
  };

  const send = async (text) => {
    const qy = (text ?? input).trim();
    if (!qy || busy) return;
    setErr(''); setInput('');
    const next = [...msgs, { role: 'user', content: qy }];
    setMsgs(next); setBusy(true);
    try {
      const r = await api.post('/help/ask', { messages: next.map((m) => ({ role: m.role, content: m.content })) });
      setMsgs((m) => [...m, { role: 'assistant', content: r.answer }]);
      readAloud(r.answer);
    } catch (e) {
      const msg = e?.data?.error || e?.message || 'Não consegui responder agora.';
      setMsgs((m) => [...m, { role: 'assistant', content: msg, error: true }]);
      setErr(msg);
    } finally { setBusy(false); }
  };

  const toggleMic = () => {
    if (!SR) return;
    if (listening) { try { recRef.current?.stop?.(); } catch { /* ok */ } return; }
    try {
      const rec = new SR();
      rec.lang = 'pt-BR'; rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 1;
      let finalText = '';
      rec.onresult = (ev) => {
        let interim = '';
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const t = ev.results[i][0].transcript;
          if (ev.results[i].isFinal) finalText += t; else interim += t;
        }
        setInput((finalText + interim).trim());
      };
      rec.onerror = (ev) => { setListening(false); if (ev.error !== 'aborted' && ev.error !== 'no-speech') setErr('Não consegui ouvir. Verifique a permissão do microfone.'); };
      rec.onend = () => {
        setListening(false);
        const t = finalText.trim();
        if (t && autoSendRef.current) { autoSendRef.current = false; send(t); }
      };
      recRef.current = rec; autoSendRef.current = true;
      setErr(''); setListening(true); rec.start();
    } catch { setListening(false); setErr('O microfone não está disponível neste navegador.'); }
  };

  return (
    <>
      {!open && (
        <button type="button" onClick={() => setOpen(true)} data-help-open
          className="fixed bottom-20 right-4 z-40 flex h-14 w-14 items-center justify-center rounded-full bg-primary text-primary-fg shadow-lg transition hover:brightness-110 lg:bottom-5"
          aria-label="Abrir assistente de ajuda" title="Ajuda — tire dúvidas do sistema">
          <MessageCircleQuestion className="h-6 w-6" />
        </button>
      )}
      {open && (
        <div className="fixed inset-x-0 bottom-0 z-50 flex max-h-[85vh] flex-col rounded-t-2xl border border-line bg-surface shadow-2xl sm:inset-x-auto sm:bottom-5 sm:right-5 sm:max-h-[70vh] sm:w-[26rem] sm:rounded-2xl" data-help-panel>
          <header className="flex items-center gap-2 border-b border-line px-4 py-3">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/15 text-primary"><Bot className="h-5 w-5" /></span>
            <div className="min-w-0 flex-1">
              <div className="font-semibold text-lg leading-none">Assistente de Ajuda</div>
              <div className="text-xs text-ink-faint">Dúvidas de uso do sistema · texto ou voz</div>
            </div>
            {TTS && (
              <button type="button" onClick={() => { const v = !speak; setSpeak(v); if (!v) window.speechSynthesis.cancel(); }} aria-pressed={speak}
                className={`flex h-9 w-9 items-center justify-center rounded-lg border ${speak ? 'border-primary text-primary' : 'border-line text-ink-faint'}`} title={speak ? 'Parar de falar as respostas' : 'Falar as respostas em voz alta'}>
                {speak ? <Volume2 className="h-5 w-5" /> : <VolumeX className="h-5 w-5" />}
              </button>
            )}
            <button type="button" onClick={() => setOpen(false)} className="flex h-9 w-9 items-center justify-center rounded-lg border border-line text-ink-faint" aria-label="Fechar"><X className="h-5 w-5" /></button>
          </header>

          <div ref={listRef} className="flex-1 space-y-3 overflow-y-auto px-4 py-3">
            {!msgs.length && (
              <div className="space-y-3">
                <p className="text-sm text-ink-faint">Pergunte como fazer algo no CIFREN. Posso explicar passo a passo. Você pode escrever ou falar pelo microfone{TTS ? ', e ouvir a resposta' : ''}.</p>
                <div className="flex flex-wrap gap-2">
                  {SUGESTOES.map((s) => (
                    <button key={s} type="button" onClick={() => send(s)} className="rounded-full border border-line px-3 py-1.5 text-left text-xs hover:bg-muted">{s}</button>
                  ))}
                </div>
              </div>
            )}
            {msgs.map((m, i) => (
              <div key={i} className={m.role === 'user' ? 'flex justify-end' : 'flex justify-start'}>
                <div className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm ${m.role === 'user' ? 'bg-primary text-primary-fg' : m.error ? 'border border-red-300 bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300' : 'bg-muted text-ink'}`}>{m.content}</div>
              </div>
            ))}
            {busy && <div className="flex items-center gap-2 text-sm text-ink-faint"><Loader2 className="h-4 w-4 animate-spin" /> pensando…</div>}
          </div>

          {err && <div className="px-4 pb-1 text-xs text-red-600">{err}</div>}
          <form className="flex items-end gap-2 border-t border-line p-3" onSubmit={(e) => { e.preventDefault(); send(); }}>
            {SR && (
              <button type="button" onClick={toggleMic} aria-pressed={listening} title={listening ? 'Parar de ouvir' : 'Falar (ditado)'}
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border ${listening ? 'animate-pulse border-red-400 bg-red-50 text-red-600 dark:bg-red-950/40' : 'border-line text-ink-faint'}`}>
                {listening ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
              </button>
            )}
            <textarea rows={1} value={input} onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
              placeholder={listening ? 'Ouvindo…' : 'Escreva sua dúvida…'} maxLength={2000}
              className="input max-h-28 min-h-[44px] flex-1 resize-none py-2" />
            <button type="submit" disabled={busy || !input.trim()} aria-disabled={busy || !input.trim()}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-fg disabled:opacity-40" title="Enviar"><Send className="h-5 w-5" /></button>
          </form>
        </div>
      )}
    </>
  );
}
