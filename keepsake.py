#!/usr/bin/env python3
"""Yearly keepsake book for James: a printable PDF of the year's approved memories, answers, recipes, sayings,
letters that have ALREADY OPENED (never sealed ones), candle notes, and a selection of photos.

Usage:  python3 keepsake.py [YEAR] [--all-years] [--no-upload] [--out DIR]
  Writes DIR/keepsake-YEAR.pdf (default DIR /workspace/jim-memorial-keepsake, which is NOT part of the website)
  and, unless --no-upload, stores it in Cloud Storage as keepsake/keepsake-YEAR.pdf and keepsake/latest.pdf,
  which only approvers can download (admin.html -> Keepsake book).
Uses the Firebase CLI login on this machine (tools/fb_token.js) to read Firestore, so it must itself refuse to open
sealed letters: a letter body is only fetched when its envelope is approved AND its date has passed / its milestone
is marked reached / it is a "whenever you miss me" letter."""
import json, os, sys, re, io, html, uuid, datetime, subprocess, urllib.request, urllib.parse, urllib.error, tempfile
from PIL import Image, ImageOps
from reportlab.lib.pagesizes import letter
from reportlab.lib.units import inch
from reportlab.lib import colors
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.enums import TA_CENTER, TA_LEFT, TA_RIGHT
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (BaseDocTemplate, PageTemplate, Frame, Paragraph, Spacer, Image as RLImage, PageBreak,
                                Table, TableStyle, KeepTogether, NextPageTemplate, CondPageBreak)

ROOT = os.path.dirname(os.path.abspath(__file__))
CFG = json.load(open(os.path.join(ROOT, 'site.json')))
FB = CFG['firebase']; PROJECT = FB['projectId']; BUCKET = FB['storageBucket']
FS = f'https://firestore.googleapis.com/v1/projects/{PROJECT}/databases/(default)/documents'
args = [a for a in sys.argv[1:]]
YEAR = int(next((a for a in args if a.isdigit()), datetime.date.today().year))
ALL = '--all-years' in args; UPLOAD = '--no-upload' not in args
OUT = args[args.index('--out') + 1] if '--out' in args else '/workspace/jim-memorial-keepsake'
NOW = datetime.datetime.now(datetime.timezone.utc)

# ---------- data ----------
_tok = None
def tok():
    global _tok
    if not _tok: _tok = subprocess.check_output(['node', os.path.join(ROOT, 'tools/fb_token.js')]).decode().strip()
    return _tok
def req(url, data=None, method=None, headers=None, raw=False):
    h = {'Authorization': 'Bearer ' + tok()}; h.update(headers or {})
    r = urllib.request.Request(url, data=data, method=method, headers=h)
    with urllib.request.urlopen(r) as resp: b = resp.read()
    return b if raw else json.loads(b or b'{}')
def val(v):
    k, x = next(iter(v.items()))
    if k == 'integerValue': return int(x)
    if k == 'doubleValue': return float(x)
    if k == 'timestampValue': return datetime.datetime.fromisoformat(x.replace('Z', '+00:00'))
    if k == 'mapValue': return {kk: val(vv) for kk, vv in x.get('fields', {}).items()}
    if k == 'arrayValue': return [val(vv) for vv in x.get('values', [])]
    if k == 'nullValue': return None
    return x
def docs(coll):
    out, page = [], None
    while True:
        try: d = req(FS + f'/{coll}?pageSize=300' + (f'&pageToken={page}' if page else ''))
        except urllib.error.HTTPError: return out
        for x in d.get('documents', []):
            row = {k: val(v) for k, v in x.get('fields', {}).items()}; row['id'] = x['name'].split('/')[-1]; out.append(row)
        page = d.get('nextPageToken')
        if not page: return out
def in_year(r): return ALL or (r.get('createdAt') and r['createdAt'].year == YEAR)
def approved(coll): return sorted([r for r in docs(coll) if r.get('status') == 'approved' and in_year(r)], key=lambda r: r.get('createdAt') or NOW)

memories, answers, recipes, sayings, candles = (approved(c) for c in ('memories', 'answers', 'recipes', 'sayings', 'candles'))
questions = {q['id']: q for q in docs('questions')}
messages = [m for m in approved('messages') if not m.get('tataVoice')]
voice = [m for m in approved('messages') if m.get('tataVoice')]
reached = {m['id'] for m in docs('milestones') if m.get('unlocked')}
MS = {m['id']: m['label'] for m in CFG.get('milestones', [])}
def letter_is_open(l):
    if l.get('status') != 'approved': return False
    if l.get('unlockAt'): return l['unlockAt'] <= NOW
    m = l.get('milestone')
    return m == 'miss-me' or (m in reached)
letters = []
for l in sorted(docs('letters'), key=lambda r: r.get('createdAt') or NOW):
    if not letter_is_open(l): continue          # sealed: never fetched, never printed
    try: body = val(req(FS + '/letterBodies/' + l['id'])['fields']['text'])
    except Exception: continue
    letters.append(dict(frm=l['from'] if l.get('showFrom', True) else 'Someone who loves you', label=l.get('label') or l.get('milestoneLabel') or MS.get(l.get('milestone'), ''), text=body))
try:
    for l in json.load(open(CFG['letters_file'])).get('letters', []):
        if not l.get('example') and l['unlock'] <= datetime.date.today().isoformat():
            letters.append(dict(frm=l['from'] if l.get('show_from', True) else 'Someone who loves you', label=l.get('label', ''), text=l['text']))
except FileNotFoundError: pass
try: candle_count = val(req(FS + '/stats/candles')['fields']['count'])
except Exception: candle_count = 0

# photos: an even spread of the gallery plus this year's approved uploaded photos
tmp = tempfile.mkdtemp(prefix='keepsake-')
def jpg_from(src_bytes_or_path, name, size=1400):
    im = Image.open(src_bytes_or_path); im = ImageOps.exif_transpose(im).convert('RGB'); im.thumbnail((size, size))
    p = os.path.join(tmp, name + '.jpg'); im.save(p, 'JPEG', quality=86); return p, im.size
full = os.path.join(ROOT, 'media/full')
stems = sorted(f[:-5] for f in os.listdir(full) if f.endswith('.webp'))
N = int(CFG.get('keepsake_photos', 24))
pick = [stems[round(i * (len(stems) - 1) / max(1, N - 1))] for i in range(min(N, len(stems)))] if stems else []
photos = [jpg_from(os.path.join(full, s + '.webp'), s) for s in pick]
up_photos = []
for u in approved('uploads'):
    if not str(u.get('contentType', '')).startswith('image/'): continue
    try:
        b = req(f'https://storage.googleapis.com/storage/v1/b/{BUCKET}/o/' + urllib.parse.quote(u['path'], safe='') + '?alt=media', raw=True)
        up_photos.append((jpg_from(io.BytesIO(b), 'u-' + u['id']), u))
    except Exception as ex: print('skip upload', u['id'], ex, file=sys.stderr)
feat = os.path.splitext(CFG.get('featured') or (stems[0] if stems else ''))[0]
cover = jpg_from(os.path.join(full, feat + '.webp'), 'cover', 1800) if feat else None

# ---------- design ----------
FD = '/usr/share/fonts/truetype/sand-box/google/IBM Plex Serif/'
for n, f in (('Serif', 'IBMPlexSerif-Regular.ttf'), ('Serif-It', 'IBMPlexSerif-Italic.ttf'), ('Serif-Bd', 'IBMPlexSerif-SemiBold.ttf'), ('Serif-Lt', 'IBMPlexSerif-Light.ttf'), ('Serif-LtIt', 'IBMPlexSerif-LightItalic.ttf')):
    pdfmetrics.registerFont(TTFont(n, FD + f))
from reportlab.lib.fonts import addMapping
addMapping('Serif', 0, 0, 'Serif'); addMapping('Serif', 0, 1, 'Serif-It'); addMapping('Serif', 1, 0, 'Serif-Bd'); addMapping('Serif', 1, 1, 'Serif-Bd')
INK, MUTED, ACCENT, PAPER, LINE = colors.HexColor('#3b3530'), colors.HexColor('#8a7f74'), colors.HexColor('#a8865b'), colors.HexColor('#faf7f2'), colors.HexColor('#eadfce')
S = lambda name, **k: ParagraphStyle(name, fontName=k.pop('font', 'Serif'), textColor=k.pop('color', INK), **k)
body = S('b', fontSize=11.5, leading=17.5, spaceAfter=8)
small = S('s', fontSize=9.5, leading=13, color=MUTED)
eyebrow = S('e', font='Serif-Bd', fontSize=8.5, leading=11, color=ACCENT, alignment=TA_CENTER, spaceAfter=4)
h1 = S('h1', font='Serif-Lt', fontSize=30, leading=36, alignment=TA_CENTER, spaceAfter=6)
h2 = S('h2', font='Serif-Lt', fontSize=22, leading=28, alignment=TA_CENTER, spaceBefore=4, spaceAfter=14)
h3 = S('h3', font='Serif-Bd', fontSize=13, leading=17, spaceAfter=4)
quote = S('q', font='Serif-LtIt', fontSize=12.5, leading=19, spaceAfter=4)
cite = S('c', fontSize=10, leading=14, color=MUTED, alignment=TA_RIGHT, spaceAfter=14)
center = S('ctr', fontSize=12, leading=18, alignment=TA_CENTER)
E = lambda t: html.escape(str(t or '')).replace('\n', '<br/>')

W, H = letter; M = 0.85 * inch
def paper(c, d):
    c.saveState(); c.setFillColor(PAPER); c.rect(0, 0, W, H, stroke=0, fill=1)
    if d.page > 1:
        c.setFont('Serif-It', 8.5); c.setFillColor(MUTED)
        c.drawCentredString(W / 2, 0.5 * inch, f'Remembering Tata · {"Keepsake" if ALL else str(YEAR) + " keepsake"} for James · {d.page}')
        c.setStrokeColor(LINE); c.setLineWidth(.6); c.line(M, H - 0.6 * inch, W - M, H - 0.6 * inch)
    c.restoreState()
doc = BaseDocTemplate(os.path.join(OUT, f'keepsake-{YEAR}.pdf' if not ALL else 'keepsake-all.pdf'), pagesize=letter, leftMargin=M, rightMargin=M, topMargin=M, bottomMargin=M,
                      title=f'Remembering Tata · {YEAR} keepsake for James', author='Made with love for James')
doc.addPageTemplates([PageTemplate('p', [Frame(M, M, W - 2 * M, H - 2 * M, id='f')], onPage=paper)])
os.makedirs(OUT, exist_ok=True)
def img(path_size, maxw, maxh):
    p, (w, h) = path_size; r = min(maxw / w, maxh / h); return RLImage(p, w * r, h * r)
def ornament(): return Paragraph('· ✦ ·', S('o', fontSize=12, alignment=TA_CENTER, color=ACCENT, spaceBefore=6, spaceAfter=10))
def section(title, sub=None):
    out = [CondPageBreak(3 * inch), Spacer(1, 6), Paragraph(E(title), h2)]
    if sub: out.append(Paragraph(E(sub), S('sub', fontSize=11, leading=16, color=MUTED, alignment=TA_CENTER, spaceAfter=16)))
    return out

st = []
# cover
st += [Spacer(1, .5 * inch), Paragraph('A KEEPSAKE FOR JAMES', eyebrow), Paragraph('Remembering Tata', h1),
       Paragraph(E(CFG['full_name']), S('n', fontSize=13, alignment=TA_CENTER, color=MUTED, spaceAfter=18))]
if cover: st += [img(cover, W - 2 * M - 1.4 * inch, 5.2 * inch), Spacer(1, 16)]
st += [Paragraph(E(CFG.get('dates', '')), S('d', fontSize=10.5, alignment=TA_CENTER, color=MUTED)), Spacer(1, 10),
       Paragraph('All years' if ALL else str(YEAR), S('y', font='Serif-Lt', fontSize=20, alignment=TA_CENTER, color=ACCENT)), PageBreak()]
# dedication + about
st += [Spacer(1, 1.4 * inch), Paragraph(E(CFG.get('dedication', '')), S('ded', font='Serif-LtIt', fontSize=15, leading=24, alignment=TA_CENTER)), ornament()]
if CFG.get('playlist_note'): st += [Paragraph('♪ ' + E(CFG['playlist_note']), S('pl', font='Serif-It', fontSize=11.5, leading=17, alignment=TA_CENTER, color=MUTED))]
st.append(PageBreak())
try:
    about = open(os.path.join(ROOT, 'content/about.html')).read()
    paras = [html.unescape(re.sub(r'<[^>]+>', '', p)).strip() for p in re.findall(r'<p[^>]*>(.*?)</p>', about, re.S)]
    paras = [p for p in paras if p and not p.startswith('[') and '→' not in p]
    if paras: st += section('About Your Tata') + [Paragraph(E(p), body) for p in paras]
except FileNotFoundError: pass
if memories:
    st += section('Memories of Your Tata', 'Shared by the people who loved him')
    for m in memories:
        blk = ([Paragraph(E(m['prompt']).upper(), S('pe', font='Serif-Bd', fontSize=8, color=ACCENT, spaceAfter=3))] if m.get('prompt') else []) + \
              [Paragraph(E(m['text']), quote), Paragraph('— ' + E(m['name']) + (', ' + E(m['relationship']) if m.get('relationship') else ''), cite)]
        st.append(KeepTogether(blk))
if answers:
    st += section('Ask about Tata', 'Questions about your Tata, answered by family and friends')
    by_q = {}
    for a in answers: by_q.setdefault(a['questionId'], []).append(a)
    for qid, al in by_q.items():
        st.append(Paragraph(E(questions.get(qid, {}).get('text', 'A question about Tata')), h3))
        for a in al: st += [Paragraph(E(a['text']), quote), Paragraph('— ' + E(a['name']), cite)]
if letters:
    st += section('Letters That Have Opened', 'Letters written for you, now ready to read')
    for l in letters:
        st += ([Paragraph(E(l['label']).upper(), S('le', font='Serif-Bd', fontSize=8, color=ACCENT, spaceAfter=4))] if l['label'] else []) + \
              [Paragraph(E(l['text']), body), Paragraph('From ' + E(l['frm']), cite), ornament()]
if recipes:
    st += section("Tata's Cookbook")
    for r in recipes:
        ing = ''.join('• ' + E(x.strip()) + '<br/>' for x in r['ingredients'].split('\n') if x.strip())
        steps = ''.join(f'{i}. ' + E(x.strip()) + '<br/>' for i, x in enumerate([x for x in r['steps'].split('\n') if x.strip()], 1))
        blk = [Paragraph(E(r['title']), S('rt', font='Serif-Lt', fontSize=17, leading=22, alignment=TA_CENTER, spaceAfter=4))]
        if r.get('story'): blk.append(Paragraph(E(r['story']), S('rs', font='Serif-It', fontSize=10.5, leading=15, alignment=TA_CENTER, color=MUTED, spaceAfter=8)))
        t = Table([[Paragraph('<b>Ingredients</b><br/>' + ing, S('ri', fontSize=10.5, leading=15)), Paragraph('<b>Steps</b><br/>' + steps, S('rp', fontSize=10.5, leading=15))]],
                  colWidths=[(W - 2 * M) * .38, (W - 2 * M) * .62])
        t.setStyle(TableStyle([('VALIGN', (0, 0), (-1, -1), 'TOP'), ('LEFTPADDING', (0, 0), (-1, -1), 6), ('LINEAFTER', (0, 0), (0, 0), .5, LINE)]))
        blk += [t, Paragraph('Shared by ' + E(r['name']), cite)]
        st.append(KeepTogether(blk))
if sayings:
    st += section('Things Tata Used to Say')
    label = {'saying': 'He always said', 'joke': 'His joke', 'nickname': 'A nickname'}
    for s in sayings:
        st.append(KeepTogether([Paragraph(label.get(s['kind'], '').upper(), S('se', font='Serif-Bd', fontSize=8, color=ACCENT, alignment=TA_CENTER)),
                                Paragraph('“' + E(s['text']) + '”', S('sq', font='Serif-LtIt', fontSize=15, leading=21, alignment=TA_CENTER, spaceAfter=2)),
                                Paragraph(E(s.get('context', '')), S('sc', fontSize=9.5, alignment=TA_CENTER, color=MUTED)) if s.get('context') else Spacer(1, 0),
                                Paragraph('— ' + E(s['name']), S('sn', fontSize=9.5, alignment=TA_CENTER, color=MUTED, spaceAfter=16))]))
if candle_count or candles or messages or voice:
    st += section('Lights for Tata')
    if candle_count: st.append(Paragraph(('1 candle has' if candle_count == 1 else f'{candle_count:,} candles have') + ' been lit for your Tata on his website.', center))
    if messages: st.append(Paragraph(('1 voice or video message was' if len(messages) == 1 else f'{len(messages)} voice and video messages were') + ' recorded for you. You can play them on the website.', center))
    if voice: st.append(Paragraph(('1 recording of' if len(voice) == 1 else f'{len(voice)} recordings of') + " your Tata's own voice " + ('is' if len(voice) == 1 else 'are') + " saved in the Tata's Voice section.", center))
    st.append(Spacer(1, 10))
    for c in candles: st.append(Paragraph('✦ ' + E(c['note']) + (' <font color="#8a7f74">— ' + E(c['name']) + '</font>' if c.get('name') else ''), S('cn', fontSize=11, leading=16, alignment=TA_CENTER, spaceAfter=6)))
# photo pages: 2 x 3 grid
allp = [(p, None) for p in photos] + [(p, u) for p, u in up_photos]
if allp:
    st += [PageBreak(), Paragraph('Photos of Your Tata', h2)]
    cw, ch = (W - 2 * M - 12) / 2, (H - 2 * M - 70) / 3
    for i in range(0, len(allp), 6):
        cells = []
        for p, u in allp[i:i + 6]:
            cap = Paragraph(E((u.get('caption') + ' · ' if u.get('caption') else '') + 'Shared by ' + u['name']) if u else '', S('pc', fontSize=8, alignment=TA_CENTER, color=MUTED))
            cells.append([img(p, cw - 10, ch - 22), cap])
        rows = [cells[j:j + 2] for j in range(0, len(cells), 2)]
        rows = [[Table([[c[0]], [c[1]]], rowHeights=[ch - 20, 16]) for c in r] + ([''] if len(r) == 1 else []) for r in rows]
        t = Table(rows, colWidths=[cw + 6, cw + 6], rowHeights=[ch] * len(rows))
        t.setStyle(TableStyle([('ALIGN', (0, 0), (-1, -1), 'CENTER'), ('VALIGN', (0, 0), (-1, -1), 'MIDDLE')]))
        st += [t] + ([PageBreak()] if i + 6 < len(allp) else [])
st += [PageBreak(), Spacer(1, 3 * inch), Paragraph(E(CFG.get('footer', 'Made with love for James')), S('end', font='Serif-LtIt', fontSize=16, alignment=TA_CENTER)), ornament(),
       Paragraph(f'Made {datetime.date.today().strftime("%B %-d, %Y")}', S('m', fontSize=9, alignment=TA_CENTER, color=MUTED))]
doc.build(st)
pdf = doc.filename
print(f'Keepsake: {pdf}  ({os.path.getsize(pdf) // 1024} KB; memories {len(memories)}, answers {len(answers)}, letters {len(letters)}, recipes {len(recipes)}, sayings {len(sayings)}, candle notes {len(candles)}, photos {len(allp)})')

if UPLOAD:
    data = open(pdf, 'rb').read()
    for name in (f'keepsake/{os.path.basename(pdf)}', 'keepsake/latest.pdf'):
        meta = {'name': name, 'contentType': 'application/pdf', 'metadata': {'firebaseStorageDownloadTokens': str(uuid.uuid4())}}
        bnd = 'ks' + uuid.uuid4().hex
        payload = (f'--{bnd}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{json.dumps(meta)}\r\n--{bnd}\r\nContent-Type: application/pdf\r\n\r\n').encode() + data + f'\r\n--{bnd}--\r\n'.encode()
        req(f'https://storage.googleapis.com/upload/storage/v1/b/{BUCKET}/o?uploadType=multipart', data=payload, method='POST', headers={'Content-Type': f'multipart/related; boundary={bnd}'})
        print('Uploaded gs://' + BUCKET + '/' + name + ' (approvers only)')
