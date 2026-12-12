#!/usr/bin/env python3
"""Seed the PRIVATE Tata AI voice library with audio pulled from the gallery videos (Kululu source folder) and from any
approved video/audio uploads and messages. Each clip becomes an unreviewed candidate (voiceLibrary/seed-...), approver-only.
Nobody can tell automatically who is speaking: approvers tag that on the Family Dashboard (Tata AI tab).

Speech estimate: Silero VAD (onnxruntime, model at /workspace/jim-memorial-ai/silero_vad.onnx) when available,
otherwise ffmpeg silencedetect. Idempotent: clips already in the library are skipped.
Usage: python3 tools/seed_voice_library.py [--dry-run]"""
import json, os, subprocess, sys, uuid, urllib.request, urllib.parse, tempfile, wave
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CFG = json.load(open(os.path.join(ROOT, 'site.json')))
P = CFG['firebase']['projectId']; BUCKET = CFG['firebase']['storageBucket']
FS = f'https://firestore.googleapis.com/v1/projects/{P}/databases/(default)/documents'
VAD = '/workspace/jim-memorial-ai/silero_vad.onnx'
WORK = '/workspace/jim-memorial-ai/seed'
DRY = '--dry-run' in sys.argv
_tok = None
def tok():
    global _tok
    if not _tok: _tok = subprocess.check_output(['node', os.path.join(ROOT, 'tools/fb_token.js')]).decode().strip()
    return _tok
def req(url, data=None, method='GET', headers=None):
    h = {'Authorization': 'Bearer ' + tok()}; h.update(headers or {})
    r = urllib.request.Request(url, data=data, method=method, headers=h)
    try:
        with urllib.request.urlopen(r) as resp: return resp.status, resp.read()
    except urllib.error.HTTPError as e: return e.code, e.read()

def probe(path):
    j = json.loads(subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'format=duration:stream=codec_type', '-of', 'json', path]))
    return float(j['format'].get('duration') or 0), any(s.get('codec_type') == 'audio' for s in j.get('streams', []))

def speech_vad(wav):
    import numpy as np, onnxruntime as ort
    s = ort.InferenceSession(VAD, providers=['CPUExecutionProvider'])
    w = wave.open(wav); x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0
    state = np.zeros((2, 1, 128), dtype=np.float32); ctx = np.zeros(64, dtype=np.float32); sr = np.array(16000, dtype=np.int64)
    probs = []
    for i in range(0, len(x) - 511, 512):
        chunk = np.concatenate([ctx, x[i:i + 512]])[None, :]
        out, state = s.run(None, {'input': chunk, 'state': state, 'sr': sr}); probs.append(float(out[0][0])); ctx = x[i + 448:i + 512]
    # frames of 32 ms; speech when p > 0.5, bridge gaps under 300 ms, drop bursts under 250 ms
    sp = [p > 0.5 for p in probs]; n = len(sp); i = 0
    while i < n:
        if not sp[i]:
            j = i
            while j < n and not sp[j]: j += 1
            if 0 < i and j < n and (j - i) * 0.032 < 0.3: sp[i:j] = [True] * (j - i)
            i = j
        else: i += 1
    tot = 0; i = 0
    while i < n:
        if sp[i]:
            j = i
            while j < n and sp[j]: j += 1
            if (j - i) * 0.032 >= 0.25: tot += (j - i) * 0.032
            i = j
        else: i += 1
    return round(tot, 1), 'silero-vad'

def speech_silence(audio, dur):
    out = subprocess.run(['ffmpeg', '-hide_banner', '-i', audio, '-af', 'silencedetect=noise=-35dB:d=0.4', '-f', 'null', '-'], capture_output=True, text=True).stderr
    sil = sum(float(l.split('silence_duration:')[1]) for l in out.splitlines() if 'silence_duration:' in l)
    return round(max(0, dur - sil), 1), 'ffmpeg-silencedetect'

def exists(docid): return req(f'{FS}/voiceLibrary/{docid}')[0] == 200
def V(x):
    if isinstance(x, bool): return {'booleanValue': x}
    if isinstance(x, int): return {'integerValue': str(x)}
    if isinstance(x, float): return {'doubleValue': x}
    return {'stringValue': str(x)}

def seed(docid, src, title, ref, kind):
    if exists(docid): print('skip (already in library):', docid); return None
    dur, has_audio = probe(src)
    if not has_audio: print('skip (no sound track):', ref, f'{dur:.1f}s'); return None
    os.makedirs(WORK, exist_ok=True)
    m4a = os.path.join(WORK, docid + '.m4a'); wav = os.path.join(WORK, docid + '.16k.wav')
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', src, '-vn', '-map', '0:a:0', '-c:a', 'aac', '-b:a', '160k', m4a], check=True)
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', src, '-vn', '-map', '0:a:0', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav], check=True)
    adur, _ = probe(m4a)
    try: est, how = speech_vad(wav) if os.path.exists(VAD) else speech_silence(m4a, adur)
    except Exception as e: print('VAD failed, using silencedetect:', e); est, how = speech_silence(m4a, adur)
    sil_est, _ = speech_silence(m4a, adur)
    os.remove(wav)
    path = f'voiceLibrary/{docid}/{docid}.m4a'
    print(f'{ref}: audio {adur:.1f}s, speech ~{est:.1f}s ({how}); silencedetect ~{sil_est:.1f}s')
    if DRY: return adur, est
    data = open(m4a, 'rb').read()
    meta = {'name': path, 'contentType': 'audio/mp4', 'metadata': {'firebaseStorageDownloadTokens': str(uuid.uuid4())}}
    bnd = 'vl' + uuid.uuid4().hex
    payload = (f'--{bnd}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{json.dumps(meta)}\r\n--{bnd}\r\nContent-Type: audio/mp4\r\n\r\n').encode() + data + f'\r\n--{bnd}--\r\n'.encode()
    st, b = req(f'https://storage.googleapis.com/upload/storage/v1/b/{BUCKET}/o?uploadType=multipart', data=payload, method='POST', headers={'Content-Type': f'multipart/related; boundary={bnd}'})
    assert st == 200, (st, b[:200])
    f = dict(source='seed', title=title, sourceRef=ref, sourceKind=kind, path=path, contentType='audio/mp4', size=len(data), durationSec=round(adur),
             speechEstSec=round(est), speechEstMethod=how, speaker='unreviewed', quality='unreviewed', singing=False, status='candidate')
    body = {'fields': {k: V(v) for k, v in f.items()}}
    body['fields']['createdAt'] = {'timestampValue': __import__('datetime').datetime.now(__import__('datetime').UTC).strftime('%Y-%m-%dT%H:%M:%SZ')}
    st, b = req(f'{FS}/voiceLibrary/{docid}', data=json.dumps(body).encode(), method='PATCH', headers={'Content-Type': 'application/json'})
    assert st == 200, (st, b[:200])
    return adur, est

def approved(coll):
    st, b = req(f'{FS}:runQuery', data=json.dumps({'structuredQuery': {'from': [{'collectionId': coll}], 'where': {'fieldFilter': {'field': {'fieldPath': 'status'}, 'op': 'EQUAL', 'value': {'stringValue': 'approved'}}}}}).encode(), method='POST', headers={'Content-Type': 'application/json'})
    return [r['document'] for r in json.loads(b) if 'document' in r]

tot = est = 0; n = 0
src = CFG['source_dir']
for fn in sorted(os.listdir(src)):
    if fn.lower().endswith(('.mov', '.mp4', '.m4v')):
        stem = os.path.splitext(fn)[0]
        r = seed('seed-' + stem[:60], os.path.join(src, fn), 'Gallery video ' + stem[:15], fn, 'kululu-video')
        if r: tot += r[0]; est += r[1]; n += 1
for coll in ('uploads', 'messages'):
    for d in approved(coll):
        f = d['fields']; ct = f.get('contentType', {}).get('stringValue', '')
        if not ct.startswith(('video/', 'audio/')): continue
        did = d['name'].split('/')[-1]; path = f['path']['stringValue']
        tmp = os.path.join(tempfile.gettempdir(), did)
        st, b = req(f'https://storage.googleapis.com/storage/v1/b/{BUCKET}/o/' + urllib.parse.quote(path, safe='') + '?alt=media')
        if st != 200: print('could not fetch', path, st); continue
        open(tmp, 'wb').write(b)
        r = seed(f'seed-{coll}-{did}', tmp, (f.get('caption') or f.get('name', {})).get('stringValue', coll)[:200], path, coll)
        os.remove(tmp)
        if r: tot += r[0]; est += r[1]; n += 1
print(f'Seeded {n} clip(s): {tot / 60:.1f} min of audio, ~{est / 60:.1f} min with speech (any speaker).')
