"""Monta as vídeo-aulas: corta a gravação, posiciona cada fala no instante em que a legenda apareceu,
normaliza o áudio e gera .mp4 (H.264 + AAC), .vtt (mesmas falas), capa e miniatura.
Uso: python3 compose.py [--sync] [arquivo ...]   (sem argumentos: todas as gravações em out/raw)
--sync: com a máquina sobrecarregada, o vídeo gravado pode "atrasar" em relação ao relógio; a opção localiza na imagem o
instante em que cada legenda apareceu e posiciona a narração e o .vtt nesse instante (vídeo, voz e legenda juntos)."""
import json, os, subprocess, sys, glob

RAW, TTS, OUT = 'out/raw', 'out/tts', 'out/final'
os.makedirs(OUT, exist_ok=True)
durs = json.load(open(os.path.join(TTS, 'durations.json')))


def ts(s):
    s = max(0.0, s)
    h, r = divmod(s, 3600)
    m, r = divmod(r, 60)
    return f'{int(h):02d}:{int(m):02d}:{r:06.3f}'


def sync(tl, src):
    """Troca o instante de relógio de cada fala pelo instante em que a legenda aparece no vídeo (lê a legenda na imagem)."""
    import re, tempfile, unicodedata
    import numpy as np
    FPS, X, Y, W, H = 8, 80, 280, 1120, 512
    norm = lambda s: set(w for w in re.sub(r'[^a-z0-9 ]', ' ', unicodedata.normalize('NFD', s.lower()).encode('ascii', 'ignore').decode()).split() if len(w) > 2)
    cues = tl['cues']
    words = [norm(c['text']) for c in cues]
    with tempfile.NamedTemporaryFile(dir='/tmp') as f:
        subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', src, '-vf', f'fps={FPS},crop={W}:{H}:{X}:{Y},format=gray', '-f', 'rawvideo', f.name], check=True)
        a = np.memmap(f.name, dtype=np.uint8, mode='r').reshape(-1, H, W)
        n, memo = len(a), {}

        def ocr(img):
            b = np.where(img > 185, 0, 255).astype(np.uint8)
            r = subprocess.run(['tesseract', '-', '-', '--psm', '6', '-l', 'por'], input=b'P5\n%d %d\n255\n' % (b.shape[1], b.shape[0]) + b.tobytes(), capture_output=True, env={**os.environ, 'OMP_THREAD_LIMIT': '1'})
            return norm(r.stdout.decode('utf-8', 'ignore'))

        def which(k):
            """Índice da fala escrita no quadro k (-1: nenhuma)."""
            k = max(0, min(n - 1, k))
            if k not in memo:
                memo[k] = -1
                for top in (330, 0):
                    got = ocr(a[k][top:])
                    sc = [len(w & got) / max(1, len(w)) for w in words]
                    i = int(np.argmax(sc))
                    if sc[i] >= 0.78:
                        memo[k] = i
                        break
            return memo[k]
        # trechos em que a faixa da legenda não muda: uma leitura por trecho
        cut = [0]
        for k in range(1, n):
            if np.abs(a[k][330:, 100:1020:2].astype(np.int16) - a[k - 1][330:, 100:1020:2]).mean() > 0.7:
                cut.append(k)
        found, last = {}, -1
        for k0, k1 in zip(cut, cut[1:] + [n]):
            if k1 - k0 < 3:
                continue
            for k in (k0 + (k1 - k0) // 2, k1 - 1):
                i = which(k)
                if i >= 0:
                    break
            if i > last:
                found[i], last = k0 / FPS, i
        del a
    off, miss = 0.0, []
    for i, c in enumerate(cues):
        if i in found:
            off = found[i] - c['at']
        else:
            miss.append(i)
        c['at'] = max(c['at'] + off, cues[i - 1]['at'] + 0.3 if i else 0)
    tl['end'] = max(tl['end'] + off, cues[-1]['at'] + durs[cues[-1]['id']] + 0.8)
    print(f"  sincronia: atraso final do vídeo {off:.1f}s; legendas não lidas: {len(miss)}" + (f" ({', '.join(cues[i]['id'] for i in miss)})" if miss else ''))


MAX_GAP = float(os.environ.get('MAX_GAP', '2.4'))  # silêncio máximo entre duas falas (s): o que passar é acelerado


def retime(cues, start, end):
    """Novo relógio do vídeo: acelera as pausas longas e desacelera o trecho em que a legenda ficou menos tempo que a fala.
    Devolve (expressão setpts, função tempo antigo -> novo)."""
    pts = [(0.0, 0.0)]  # (tempo gravado, tempo novo)

    def go(old, dur):
        if old > pts[-1][0] + 0.01:
            pts.append((old, pts[-1][1] + dur))
    first = cues[0]['at'] - start
    go(first, min(first, 0.6))
    for i, c in enumerate(cues):
        a = c['at'] - start
        b = (cues[i + 1]['at'] if i + 1 < len(cues) else end) - start
        d = durs[c['id']]
        last = i + 1 == len(cues)
        need, most = d + (0.9 if last else 0.3), (1.2 if last else MAX_GAP)
        if b - a < need:
            go(b, need)
        elif b - a - d - 0.35 > most:
            go(a + d + 0.35, d + 0.35)
            go(b, most)
        else:
            go(b, b - a)

    def new(t):
        for (o0, n0), (o1, n1) in zip(pts, pts[1:]):
            if t <= o1:
                return n0 + (t - o0) * (n1 - n0) / (o1 - o0)
        return pts[-1][1]
    expr = '+'.join(f'{(n1 - n0) / (o1 - o0):.5f}*(clip(T,{o0:.3f},{o1:.3f})-{o0:.3f})' for (o0, n0), (o1, n1) in zip(pts, pts[1:]))
    return expr, new


def compose(name, do_sync=False):
    tl = json.load(open(os.path.join(RAW, f'{name}.json')))
    src = os.path.join(RAW, f'{name}.webm')
    if do_sync:
        sync(tl, src)
    start, end = tl['start'], tl['end']
    length = end - start
    cues = [c for c in tl['cues'] if c['at'] >= start - 0.5]
    expr, new = retime(cues, start, end)
    for c, x in [(c, new(c['at'] - start)) for c in cues]:
        c['at'] = start + x
    length = new(length)
    end = start + length
    args = ['ffmpeg', '-y', '-loglevel', 'error', '-ss', f'{start:.3f}', '-i', src]
    flt = []
    for i, c in enumerate(cues):
        args += ['-i', os.path.join(TTS, f"{c['id']}.wav")]
        d = max(0, int((c['at'] - start) * 1000))
        flt.append(f'[{i + 1}:a]aresample=48000,adelay={d}|{d}[a{i}]')
    flt.append(f"[0:v]setpts='({expr})/TB',fps=25,tpad=stop_mode=clone:stop_duration=30[vout]")
    flt.append(''.join(f'[a{i}]' for i in range(len(cues))) + f'amix=inputs={len(cues)}:normalize=0:dropout_transition=0,'
               'loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000[aout]')
    out = os.path.join(OUT, f'{name}.mp4')
    args += ['-filter_complex', ';'.join(flt), '-map', '[vout]', '-map', '[aout]', '-r', '25',
             '-c:v', 'libx264', '-preset', os.environ.get('PRESET', 'medium'), '-crf', '27', '-pix_fmt', 'yuv420p', '-tune', 'stillimage',
             '-c:a', 'aac', '-b:a', '80k', '-ac', '1', '-t', f'{length:.3f}', '-movflags', '+faststart', out]
    subprocess.run(args, check=True)
    # legendas / transcrição (WebVTT)
    lines = ['WEBVTT', '']
    for i, c in enumerate(cues):
        a = c['at'] - start
        b = a + durs[c['id']] + 0.25
        if i + 1 < len(cues):
            b = min(b, cues[i + 1]['at'] - start - 0.02)
        lines += [str(i + 1), f'{ts(a)} --> {ts(min(b, length))}', c['text'], '']
    open(os.path.join(OUT, f'{name}.vtt'), 'w', encoding='utf-8').write('\n'.join(lines))
    # capa (cartão de abertura) e miniatura (meio da aula)
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-ss', '1.6', '-i', out, '-frames:v', '1', '-q:v', '4', os.path.join(OUT, f'{name}-capa.jpg')], check=True)
    mid = cues[len(cues) // 2]['at'] - start + 1.0 if len(cues) > 2 else length / 2
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-ss', f'{mid:.2f}', '-i', out, '-frames:v', '1', '-vf', 'scale=320:200', '-q:v', '5', os.path.join(OUT, f'{name}.jpg')], check=True)
    size = os.path.getsize(out) / 1e6
    print(f'{name}: {length:.0f}s, {len(cues)} falas, {size:.1f} MB')


SYNC = '--sync' in sys.argv
names = [a for a in sys.argv[1:] if not a.startswith('--')] or sorted(os.path.basename(f)[:-5] for f in glob.glob(os.path.join(RAW, '*.json')))
for n in names:
    if os.path.exists(os.path.join(RAW, f'{n}.webm')):
        compose(n, SYNC)
