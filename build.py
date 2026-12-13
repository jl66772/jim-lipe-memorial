#!/usr/bin/env python3
"""Rebuild the memorial site from the Kululu source folder. Incremental: only new media is processed.
Usage: python3 build.py   (then open index.html or serve the folder)"""
import json, os, subprocess, html, sys, datetime
from PIL.ExifTags import IFD
from concurrent.futures import ProcessPoolExecutor
from PIL import Image, ImageOps
ROOT = os.path.dirname(os.path.abspath(__file__))
CFG = json.load(open(os.path.join(ROOT, 'site.json')))
SRC = CFG['source_dir']
IMG_EXT = ('.jpg', '.jpeg', '.png', '.gif', '.webp', '.heic')
VID_EXT = ('.mov', '.mp4', '.m4v')
M = os.path.join(ROOT, 'media')

def do_photo(name):
    stem = os.path.splitext(name)[0]
    full, thumb = f'{M}/full/{stem}.webp', f'{M}/thumb/{stem}.webp'
    if os.path.exists(full) and os.path.exists(thumb): return stem
    try:
        im = Image.open(os.path.join(SRC, name)); im.seek(0)
        im = ImageOps.exif_transpose(im).convert('RGB')   # new image => no EXIF/GPS kept
        a = im.copy(); a.thumbnail((1600, 1600)); a.save(full, 'WEBP', quality=80, method=4)
        b = ImageOps.fit(im, (400, 400)); b.save(thumb, 'WEBP', quality=72, method=4)
        return stem
    except Exception as e:
        print('SKIP', name, e, file=sys.stderr); return None

def do_video(name):
    stem = os.path.splitext(name)[0]
    out, poster = f'{M}/video/{stem}.mp4', f'{M}/video/{stem}.jpg'
    if not os.path.exists(out):
        subprocess.run(['ffmpeg','-v','error','-y','-i',os.path.join(SRC,name),'-map_metadata','-1',
            '-vf',"scale='if(gt(iw,ih),-2,min(720,iw))':'if(gt(iw,ih),min(720,ih),-2)'",
            '-c:v','libx264','-preset','medium','-crf','27','-maxrate','2.5M','-bufsize','5M',
            '-pix_fmt','yuv420p','-c:a','aac','-b:a','96k','-movflags','+faststart',out+'.tmp.mp4'], check=True)
        os.replace(out+'.tmp.mp4', out)
    if not os.path.exists(poster):
        subprocess.run(['ffmpeg','-v','error','-y','-ss','1','-i',out,'-frames:v','1','-q:v','4',poster], check=True)
    return stem

def exif_info(name):
    """Offline only: returns (year or None, region id or None). Coordinates are never written anywhere."""
    try:
        ex = Image.open(os.path.join(SRC, name)).getexif()
        dt = ex.get_ifd(IFD.Exif).get(36867) or ex.get(306)
        year = int(dt[:4]) if dt and dt[:4].isdigit() and int(dt[:4]) > 1900 else None
        # Dates on/after the passing are almost always re-photographed prints/screenshots, so treat as undated
        if year and dt[:10].replace(':', '-') >= CFG.get('undated_after', '2026-09-26'): year = None
        g = ex.get_ifd(IFD.GPSInfo); region = None
        if g.get(2) and g.get(4):
            dms = lambda v: float(v[0]) + float(v[1]) / 60 + float(v[2]) / 3600
            lat = dms(g[2]) * (-1 if g.get(1) == 'S' else 1); lon = dms(g[4]) * (-1 if g.get(3) == 'W' else 1)
            for r in CFG.get('map_regions', []):
                a, b, c, d = r['box']
                if a <= lat <= c and b <= lon <= d: region = r['id']; break
        return year, region
    except Exception:
        return None, None

e = html.escape
def thumbs(stems, cls='grid', extra_from=None):
    return f'<div class="{cls}">' + ''.join(f'<a class="lb{" g-extra" if extra_from is not None and i >= extra_from else ""}" href="media/full/{s}.webp"><img src="media/thumb/{s}.webp" loading="lazy" decoding="async" width="400" height="400" alt="Photo of Jim shared by family and friends"></a>' for i, s in enumerate(stems)) + '</div>'

def page(fname, title, nav, body, extra_head='', extra_js='', tg_page=''):
    fbc = CFG.get('firebase') or {}
    tg = (f'<script>window.TG={json.dumps(dict(k=fbc.get("apiKey"), p=fbc.get("projectId")))};</script><script src="assets/toggles.js"></script>' if fbc else '')
    rest = (f'<section class="resting" data-rest="{tg_page}"><h2>This page is resting for now</h2><p class="center prose">James\'s family has put this page away for a little while. Everything else is still here.</p><p class="cta"><a class="gbtn" href="index.html">Back to Tata\'s page</a></p></section>' if tg_page else '')
    open(os.path.join(ROOT, fname), 'w').write(f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{e(title)}</title><meta name="robots" content="noindex"><link rel="icon" href="data:,"><link rel="stylesheet" href="assets/style.css">{tg}{extra_head}</head><body>
{nav}
<main{f' data-tg-page="{tg_page}"' if tg_page else ''}>
{body}
</main>{rest}
<p class="paused-note">Sharing new things here is paused for a little while. Thank you for your patience.</p>
<footer>{e(CFG.get("footer",""))}<span class="credit">{e(CFG.get("footer_credit",""))}</span> <a class="admin-link" href="admin.html" style="opacity:.6;font-size:.85em;margin-left:.75em">Family Dashboard</a></footer>
<div id="lb"><button class="close" aria-label="Close">&times;</button><button class="prev" aria-label="Previous">&#8249;</button><img alt=""><button class="next" aria-label="Next">&#8250;</button><div class="count"></div></div>
<script src="assets/lightbox.js"></script><script src="assets/nav.js"></script>{extra_js}</body></html>""")

# Switches on the Family Dashboard (Firestore settings/site, key "off"). assets/toggles.js hides every element whose data-tg lists a turned-off key.
FEATURE_TOGGLES = [('memory-form', 'Share-a-memory form'), ('letter-form', 'Letter form'), ('message-form', 'Record-a-message form'),
                   ('uploads', 'Photo & video uploads'), ('voice-share', "Share Tata's voice form"), ('answer-form', 'Answer forms (Ask about Tata)'),
                   ('reminders', 'Reminder sign-ups'), ('recipe-form', 'Recipe form'), ('saying-form', 'Sayings form')]
PAGE_TOGGLES = [('timeline', 'Timeline page'), ('map', 'Adventure map page'), ('kitchen', 'Cookbook & Sayings page'), ('eulogy', "Kasia's Eulogy page")]
def toggles():
    return dict(sections=[[x['id'], x.get('title') or x['id']] for x in CFG['sections']], features=FEATURE_TOGGLES, pages=PAGE_TOGGLES)
FBV = '12.6.0'
HP = '<div class="hp" aria-hidden="true"><label>Leave this empty <input name="website" tabindex="-1" autocomplete="off"></label></div>'
def fb_data():
    return dict(config=CFG.get('firebase', {}), approvers=[a.lower() for a in CFG.get('approvers', [])],
                uploads=bool(CFG.get('uploads_enabled')), birthday=CFG.get('james_birthday', ''),
                milestones=CFG.get('milestones', []), tata_birthday=CFG.get('birthday', ''), remembrance=CFG.get('remembrance_date', ''),
                notifications_live=bool(CFG.get('notifications_live')))
def fb_js(name):
    if not CFG.get('firebase'): return ''
    return f'<script>window.FB={json.dumps(fb_data())};</script><script type="module" src="assets/{name}"></script>'
def memory_form(prompts):
    photo = ('<label>Add a photo (optional)<input type="file" name="photo" accept="image/*"></label>' if CFG.get('uploads_enabled') else '')
    return ('<form id="memory-form" class="fbform" novalidate>' + HP +
        '<label>Your name<input name="name" required maxlength="80" autocomplete="name"></label>'
        '<label>How you knew Tata (optional)<input name="relationship" maxlength="80" placeholder="Friend, cousin, riding buddy…"></label>'
        '<label>Prompt (optional)<select name="prompt"><option value="">(none)</option>' + ''.join(f'<option>{e(p)}</option>' for p in prompts) + '</select></label>'
        '<label>Your memory<textarea name="text" required minlength="10" maxlength="5000" rows="6"></textarea></label>' + photo +
        '<p class="small">Memories appear on the site after James\'s family has read them.</p>'
        '<button type="submit" class="gbtn">Send memory</button><p class="form-msg" role="status" aria-live="polite"></p></form>')
def letter_form():
    ages = ''
    if CFG.get('james_birthday'):
        ages = '<label>When she turns…<select name="age"><option value="">(choose an age, or pick a date below)</option>' + ''.join(f'<option value="{a}">{a}</option>' for a in (10,13,16,18,21,25,30)) + '</select></label>'
    return ('<form id="letter-form" class="fbform" novalidate>' + HP +
        '<label>Your name<input name="from" required maxlength="80" autocomplete="name"></label>'
        '<label class="check"><input type="checkbox" name="anon"> Show me to James as "Someone who loves you"</label>'
        '<label>Title on the envelope (optional)<input name="label" maxlength="120" placeholder="For your 16th birthday, For your graduation day…"></label>' + ages +
        '<fieldset class="when"><legend>When should James open it?</legend>'
        '<label class="check"><input type="radio" name="when" value="milestone" checked> At a moment in her life</label>'
        '<label class="when-ms">Moment<select name="milestone">' + ''.join(f'<option value="{e(m["id"])}">{e(m["label"])}</option>' for m in CFG.get('milestones', [])) + '<option value="custom">Something else…</option></select></label>'
        '<label class="when-custom" hidden>Describe the moment<input name="milestoneLabel" maxlength="80" placeholder="The day you get your first job…"></label>'
        '<label class="check"><input type="radio" name="when" value="date"> On a date</label>'
        '<label class="when-date" hidden>Open on<input type="date" name="unlock"></label>'
        '<p class="small">Moment letters stay sealed until your Tata\'s family marks that moment as reached. “Whenever you miss me” letters can be read as soon as the family approves them.</p></fieldset>'
        '<label>Your letter<textarea name="text" required minlength="10" maxlength="20000" rows="10"></textarea></label>'
        '<p class="small">Your letter is sealed the moment you send it. Nobody can read it, not even the family, until its day or moment comes. '
        'The family only sees your name, the title and the date.</p>'
        '<button type="submit" class="gbtn">Seal my letter</button><p class="form-msg" role="status" aria-live="polite"></p></form>')
def upload_block():
    if not CFG.get('firebase'): return ''
    if not CFG.get('uploads_enabled'):
        k = e(CFG.get('kululu_upload_url', ''))
        return ('<div class="formbox soonbox"><p class="center"><b>Uploading photos and videos here is coming soon.</b><br>'
                f'Until December 31, 2026 you can still add them to the <a href="{k}" target="_blank" rel="noopener">Kululu album</a>, and they will show up here.</p></div>')
    return ('<details class="formbox" data-tg="uploads submit"><summary class="gbtn">Share your photos &amp; videos</summary><form id="upload-form" class="fbform" novalidate>' + HP +
        '<label>Your name<input name="name" required maxlength="80" autocomplete="name"></label>'
        '<label>Caption (optional)<input name="caption" maxlength="300"></label>'
        '<label>Photos or videos<input type="file" name="files" multiple required accept="image/*,video/*"></label>'
        '<p class="small">Photos up to 25 MB, videos up to 200 MB. They show up here after James\'s family has seen them.</p>'
        '<button type="submit" class="gbtn">Upload</button><p class="form-msg" role="status" aria-live="polite"></p></form></details>')
def write_rules():
    ap = json.dumps([a.lower() for a in CFG.get('approvers', [])])
    for n in ('firestore.rules', 'storage.rules'):
        t = open(os.path.join(ROOT, 'firebase', n + '.in')).read()
        ms = json.dumps([m['id'] for m in CFG.get('milestones', [])])
        open(os.path.join(ROOT, n), 'w').write(t.replace('__APPROVERS__', ap).replace('__MILESTONES__', ms))

def admin_html():
    """The private Family Dashboard (admin.html). Everything on it is loaded by assets/admin.js after an approver signs in;
    the security rules refuse every private read to anyone else."""
    tabs = [('approvals', 'Approvals'), ('published', 'Take down'), ('settings', 'Site settings'), ('ai', 'Tata AI'), ('tools', 'Family tools')]
    t = '<div class="tabs" role="tablist">' + ''.join(f'<button type="button" role="tab" data-tab="{i}">{e(l)}<span class="badge" id="badge-{i}" hidden></span></button>' for i, l in tabs) + '</div>'
    ap = ('<div class="tabpanel" data-panel="approvals"><p class="center" id="counts"></p><div id="queues"></div></div>')
    pub = ('<div class="tabpanel" data-panel="published" hidden><p class="small center">Everything that is live on the site. <b>Hide</b> takes it off the site right away and can be undone. <b>Delete</b> removes it for good.</p>'
           '<div class="filters"><label>Show<select id="pub-type"><option value="">Everything</option></select></label>'
           '<label>Status<select id="pub-status"><option value="live">Live on the site</option><option value="hidden">Hidden or rejected</option><option value="all">All</option></select></label>'
           '<label class="grow">Search<input id="pub-q" type="search" placeholder="Name, words…"></label></div><p class="center small" id="pub-count"></p><div id="pub-list" class="queue"></div></div>')
    st = ('<div class="tabpanel" data-panel="settings" hidden>'
          '<div class="qsec"><h3>Pause everything new</h3><label class="switch big"><input type="checkbox" id="set-pause"><span>Pause all new submissions</span></label>'
          '<p class="small center">While paused, nobody can send memories, letters, messages, photos, notes, answers, recipes, sayings or sign-ups. The forms disappear and the security rules refuse new ones. Candles can still be lit.</p></div>'
          '<div class="qsec"><h3>Sections of the home page</h3><div class="switches" id="set-sections"></div></div>'
          '<div class="qsec"><h3>Forms &amp; features</h3><div class="switches" id="set-features"></div></div>'
          '<div class="qsec"><h3>Whole pages</h3><p class="small center">A page that is off shows “This page is resting for now”.</p><div class="switches" id="set-pages"></div></div>'
          '<p class="center small" id="set-msg" role="status"></p>'
          '<div class="qsec"><h3>Email notifications</h3><p class="small center" id="notify-status"></p>'
          '<label class="switch"><input type="checkbox" id="notify-on"><span>Email the family when something new is waiting for approval</span></label>'
          '<label class="notify-to-label" for="notify-to">Send notifications to</label><textarea id="notify-to" class="notify-to" rows="3" maxlength="1000" aria-describedby="notify-to-help" placeholder="name@example.com"></textarea><p class="small notify-help" id="notify-to-help">One email address per line.</p>'
          '<p class="cta"><button class="gbtn" type="button" id="notify-save">Save notification settings</button></p><p class="center small" id="notify-msg"></p></div></div>')
    ai = ('<div class="tabpanel" data-panel="ai" hidden>'
          '<div class="ai-banner" id="ai-banner">Tata AI is <b>OFF</b>. Nothing is connected to any AI or voice service.</div>'
          '<div class="qsec"><h3>Voice library</h3><p class="small center">Private recordings of your Tata for a future voice. Only you two can see or hear these, never the public. Tag each one so we know how much clean speech we have.</p>'
          '<div class="vtotals" id="v-totals"></div>'
          '<details class="formbox"><summary class="gbtn">Add a recording</summary><form id="vlib-form" class="fbform" novalidate>'
          '<label>Title<input name="title" maxlength="200" placeholder="Voicemail from Tata, 2021"></label>'
          '<div class="recorder"><div class="rec-buttons"><button type="button" class="gbtn ghost" data-vrec="audio">🎙 Record audio</button><button type="button" class="gbtn ghost" data-vrec="video">🎥 Record video</button></div>'
          '<video class="rec-live" playsinline muted hidden></video><p class="rec-status small" aria-live="polite"></p><button type="button" class="gbtn rec-stop" hidden>■ Stop</button><div class="rec-preview"></div></div>'
          '<label>…or choose files (voice notes, videos)<input type="file" name="files" multiple accept="audio/*,video/*"></label>'
          '<p class="small">Up to 500 MB each. Playing an old voicemail out loud? Hold the phone close to the microphone in a quiet room.</p>'
          '<button class="gbtn" type="submit">Add to the voice library</button><p class="form-msg"></p></form></details>'
          '<div class="filters"><label>Show<select id="v-filter"><option value="">All</option><option value="unreviewed">Not tagged yet</option><option value="yes">Tata speaking</option><option value="family">From family</option></select></label></div>'
          '<div id="v-list" class="queue"></div></div>'
          '<div class="qsec"><h3>Guardrails &amp; persona</h3><form id="ai-form" class="fbform" novalidate>'
          '<fieldset><legend>Before it can ever be turned on</legend><p class="small">All four must be complete. Until then the switch below stays locked (the security rules enforce this too).</p><div id="ai-checklist"></div></fieldset>'
          '<label class="switch big"><input type="checkbox" name="enabled" id="ai-enabled" disabled><span>Tata AI on</span></label><p class="small" id="ai-lock"></p>'
          '<label>Who may talk with it (one email per line)<textarea name="allowedUsers" rows="2" maxlength="1000"></textarea></label>'
          '<label>Longest conversation (minutes)<input name="sessionMinutes" type="number" min="5" max="120" step="5"></label>'
          '<label>Persona instructions<textarea name="persona" rows="12" maxlength="20000"></textarea></label>'
          '<label>Hard rules (one per line; these always win)<textarea name="hardRules" rows="10" maxlength="10000"></textarea></label>'
          '<fieldset><legend>What it may know (approved family content only)</legend><div id="ai-sources" class="switches"></div></fieldset>'
          '<button class="gbtn" type="submit">Save guardrails</button><p class="form-msg"></p></form></div></div>')
    tools = ('<div class="tabpanel" data-panel="tools" hidden>'
             '<div class="qsec" id="yt-panel"><h3>You &amp; Tata photos</h3><p class="small center">Photos of James and her Tata together, shown in the “You &amp; Tata” section. Add one or more photos, give them captions, change their order with the arrows, hide one for a while, or remove it.</p>'
             '<form id="yt-form" class="fbform" novalidate><label>Photos<input type="file" name="files" multiple accept="image/*" required></label><label>Caption for these photos (optional)<input name="caption" maxlength="300" placeholder="James and Tata at the lake"></label><button class="gbtn" type="submit">Add to You &amp; Tata</button><p class="form-msg" role="status"></p></form>'
             '<div id="yt-list" class="queue yt-admin"></div></div>'
             '<div class="qsec" id="candles-panel"><h3>Candles</h3><div id="candle-stats" class="cstats"></div>'
             '<p class="small center">Every candle is recorded, even one lit without a name or message. Blank candles can be removed here, one at a time or all at once. Candles with a name or message can be hidden or deleted one at a time.</p>'
             '<p class="cta"><button class="gbtn ghost danger" type="button" id="candle-clear-blank">Remove all blank candles from this year</button></p>'
             '<div class="filters"><label>Show<select id="candle-filter"><option value="all">All candles this year</option><option value="blank">Blank candles</option><option value="text">Candles with a name or message</option></select></label></div>'
             '<div id="candle-list" class="queue"></div><h3 class="center" style="margin-top:1.2rem">Past years</h3><div id="candle-years" class="queue"></div></div>'
             '<div class="qsec"><h3>Grow-up milestones</h3><p class="small center">When James reaches one of these moments, mark it here. Every approved letter waiting for it opens for her. “Whenever you miss me” letters open as soon as you approve them.</p><div id="q-milestones" class="queue"></div></div>'
             '<div class="qsec"><h3>Ask about Tata: questions</h3><form id="q-form" class="fbform inline"><label>New question<input name="text" maxlength="200" placeholder="What was his favorite food?"></label><button class="gbtn" type="submit">Post question</button></form><div id="q-questions" class="queue"></div></div>'
             '<div class="qsec"><h3>Tata\'s voice: add a clip directly</h3><p class="small center">Upload a recording of Jim talking, laughing or singing. It goes straight into the Tata\'s Voice section. You can also mark any approved message or video with “Mark as Tata\'s voice”.</p>'
             '<form id="voice-form" class="fbform inline"><label>Who shared it<input name="name" maxlength="80" value="James\'s family"></label><label>Caption<input name="caption" maxlength="300" placeholder="Tata singing Sugar, Sugar"></label><label>Clip<input type="file" name="clip" accept="audio/*,video/*"></label><button class="gbtn" type="submit">Add to Tata\'s Voice</button><p class="form-msg"></p></form></div>'
             '<div class="qsec"><h3>Reminder sign-ups</h3><p class="small center">Private list of people who asked for a reminder before Tata\'s birthday and remembrance day. Nothing is emailed from the site.</p><p class="cta"><button class="gbtn ghost" id="csv-btn" type="button">Download CSV</button></p><div id="q-subscribers" class="queue"></div></div>'
             '<div class="qsec"><h3>Keepsake book</h3><p class="small center">A printable book of this year\'s memories, answers, recipes, sayings, opened letters and photos.</p><p class="cta"><button class="gbtn" id="keepsake-btn" type="button">Download the latest keepsake (PDF)</button></p><p class="center small" id="keepsake-msg"></p></div></div>')
    return ('<section class="admin"><h2>Family Dashboard</h2><p class="center" id="who">Loading…</p><p class="cta">'
            '<button class="gbtn" id="signin" hidden>Sign in with Google</button><button class="gbtn ghost" id="signout" hidden>Sign out</button></p>'
            '<div id="queue" hidden>' + t + ap + pub + st + ai + tools + '<div id="admin-extra"></div></div></section>')

# ---------- Kasia's eulogy: content/eulogy.txt is the source of truth (her words, verbatim) ----------
EULOGY_PULL = ('We never got to grow a corn maze.', 'Sometimes magic can bring you to life.', "My heart is always James, so there's nothing to worry about.")
def eulogy_typo(t):
    """Typographic cleanup only: curly quotes and apostrophes, and an em dash for ' -- '. No words change."""
    t = t.replace(' -- ', ' \u2014 ')
    out, dq_open = [], True
    for i, ch in enumerate(t):
        if ch == '"':
            out.append('\u201c' if dq_open else '\u201d'); dq_open = not dq_open
        elif ch == "'":
            prev = t[i-1] if i else ' '
            out.append('\u2018' if (prev.isspace() or prev in '([') else '\u2019')
        else:
            out.append(ch)
    return ''.join(out)
def eulogy_paragraphs():
    raw = open(os.path.join(ROOT, 'content', 'eulogy.txt'), encoding='utf-8').read()
    return [p.strip() for p in raw.strip().split('\n\n') if p.strip()]
def eulogy_invite():
    return ('<section class="eulogy-invite" id="eulogy-invite" data-tg="eulogy"><div class="eulogy-card">'
            '<div class="eyebrow">Words for James</div><p>A eulogy by Kasia, James\'s mom.</p>'
            '<p class="cta"><a href="eulogy.html">Read Kasia\'s eulogy \u2192</a></p></div></section>\n')
def eulogy_page(navbar):
    paras = eulogy_paragraphs()
    body = ['<article class="eulogy"><header class="eulogy-head"><div class="eyebrow">A eulogy by Kasia</div>'
            '<h1>Words for James</h1><p class="eulogy-by">Kasia\u2019s words for James, in memory of her Tata</p></header>'
            '<div class="eulogy-text" id="eulogy-text">']
    for i, p in enumerate(paras):
        cls = []
        if any(k in p for k in EULOGY_PULL): cls.append('eulogy-pull')
        if i == len(paras) - 1: cls.append('eulogy-end')
        body.append(f'<p{(" class=" + chr(34) + " ".join(cls) + chr(34)) if cls else ""}>{e(eulogy_typo(p))}</p>')
    body.append('</div><div class="eulogy-flourish" aria-hidden="true">\u2767</div>'
                '<p class="cta eulogy-back"><a href="index.html">Back to Tata\'s page</a></p></article>')
    page('eulogy.html', 'Words for James \u2014 a eulogy by Kasia \u00b7 ' + CFG['title'], navbar('index.html'), ''.join(body), tg_page='eulogy')

def main():
    for d in ('full','thumb','video'): os.makedirs(f'{M}/{d}', exist_ok=True)
    files = sorted(os.listdir(SRC))
    photos = [f for f in files if f.lower().endswith(IMG_EXT)]
    videos = [f for f in files if f.lower().endswith(VID_EXT)]
    with ProcessPoolExecutor() as ex:
        stems = [s for s in ex.map(do_photo, photos) if s]
        info = dict(zip([os.path.splitext(p)[0] for p in photos], ex.map(exif_info, photos)))
    vstems = [do_video(v) for v in videos]
    feat = os.path.splitext(CFG.get('featured') or stems[0])[0]
    today = datetime.date.today().isoformat()
    secs = CFG['sections']

    def navbar(prefix):
        main_l = [(s['id'], s['nav']) for s in secs if s.get('nav') and not s.get('more')]
        more_l = [(s['id'], s['nav']) for s in secs if s.get('nav') and s.get('more')]
        a = ''.join(f'<a data-tg="{i}" href="{prefix}#{i}">{e(t)}</a>' for i, t in main_l)
        a += '<a data-tg="timeline" href="timeline.html">Timeline</a><a data-tg="map" href="map.html">Map</a>'
        a += '<details class="more"><summary>More</summary><div>' + ''.join(f'<a data-tg="{i}" href="{prefix}#{i}">{e(t)}</a>' for i, t in more_l) + '<a data-tg="kitchen" href="kitchen.html">Cookbook &amp; Sayings</a><a data-tg="eulogy" href="eulogy.html">Kasia&#39;s Eulogy</a></div></details>'
        return f'<nav><a class="home" href="{prefix or "#top"}">Home</a>{a}</nav>'

    def b_potd():
        return ('<div class="potd"><a id="potd-link" class="potd-img" href="#"><img id="potd-img" alt="Photo of the day"></a>'
                '<div><div class="eyebrow">Photo of the Day</div><p id="potd-date" class="small"></p><p id="potd-cap">A different photo of your Tata every day.</p>'
                '<p><a href="#" id="potd-open" class="potd-open">Open it bigger →</a></p></div></div>')
    def b_photos():
        # Show a first batch only; gallery.js reveals more in batches. All photos stay in the page, so the lightbox can page through every one.
        n0 = int(CFG.get('gallery_initial', 24)); bt = int(CFG.get('gallery_batch', 24))
        grid = thumbs(stems, extra_from=n0).replace('<div class="grid">', f'<div class="grid" id="home-gallery" data-initial="{n0}" data-batch="{bt}">', 1)
        more = ''
        if len(stems) > n0:
            more = ('<div class="gallery-more" id="gallery-more"><p class="gallery-count" aria-live="polite"></p><div class="cta">'
                    '<button type="button" class="gbtn" id="gallery-more-btn">Show more photos</button>'
                    '<button type="button" class="gbtn ghost" id="gallery-all-btn">Show all photos</button>'
                    '<button type="button" class="gbtn ghost" id="gallery-less-btn" hidden>Show fewer</button></div>'
                    f'<noscript><style>#{ "home-gallery" } a.g-extra{{display:block!important}}</style></noscript></div>')
        shared = ('<div id="shared-photos" hidden><h3 class="center">Shared here by family and friends</h3><div class="grid"></div><div class="videos"></div></div>')
        return f'<p class="placeholder" style="font-style:normal">{e(CFG.get("photos_note","{n} photos").format(n=len(stems)))}</p>' + grid + more + shared + upload_block()
    def b_videos(): return '<div class="videos">' + ''.join(f'<video controls preload="none" playsinline poster="media/video/{s}.jpg" src="media/video/{s}.mp4"></video>' for s in vstems) + '</div>'
    def b_memories():
        mem = json.load(open(os.path.join(ROOT, 'content/memories.json'))).get('memories', [])
        prompts = ["My favorite Jim story", "What I'd want James to know about her Tata", "The funniest thing he ever did", "An adventure we shared"]
        h = '<p class="center">Did you know Jim? Share a memory for James using one of these prompts:</p><div class="prompts">' + ''.join(f'<span>{e(p)}</span>' for p in prompts) + '</div>'
        h += '<details class="formbox" data-tg="memory-form submit"><summary class="gbtn">Share a memory</summary>' + memory_form(prompts) + '</details>'
        h += '<div class="memcards" id="live-memories">' + ''.join(f'<blockquote class="memcard"><div class="eyebrow">{e(m.get("prompt",""))}</div><p>{e(m["text"])}</p><cite>{e(m.get("name",""))}</cite></blockquote>' for m in mem) + '</div>'
        if not mem: h += '<p class="placeholder" id="memories-empty">[Approved memories from family and friends will appear here]</p>'
        return h
    def b_letters():
        try: L = json.load(open(CFG['letters_file'])).get('letters', [])
        except FileNotFoundError: L = []
        h = '<p class="center prose">Family and friends are writing letters for you to open at special moments in your life. Each one stays sealed until its day comes.</p><div class="letters" id="live-letters">'
        for l in sorted(L, key=lambda x: x['unlock']):
            frm = e(l['from']) if l.get('show_from', True) else 'Someone who loves you'
            if l['unlock'] <= today and not l.get('example'):
                h += f'<article class="letter open"><div class="eyebrow">{e(l.get("label",""))}</div><p>{e(l["text"]).replace(chr(10),"<br>")}</p><cite>From {frm}</cite></article>'
            else:  # sealed: letter text is NEVER written to the site
                d = datetime.date.fromisoformat(l['unlock']).strftime('%B %-d, %Y')
                h += f'<article class="letter sealed"><div class="seal">✉</div><div class="eyebrow">Sealed</div><h3>{e(l.get("label") or "Opens on " + d)}</h3><p>Opens {d}</p><cite>From {frm}</cite></article>'
        h += '</div>' + ('' if L else '<p class="placeholder">[No letters yet]</p>')
        return h + '<details class="formbox" data-tg="letter-form submit"><summary class="gbtn">Write a letter to James</summary>' + letter_form() + '</details>'
    def b_playlist():
        u = CFG.get('playlist_embed_url')
        note = CFG.get('playlist_note')
        nh = f'<p class="center prose" style="font-style:italic;margin-bottom:1rem">♪ {e(note)}</p>' if note else ''
        if u: return nh + f'<div class="playlist"><iframe src="{e(u)}" loading="lazy" allow="autoplay; clipboard-write; encrypted-media; picture-in-picture" title="Tata&#39;s Playlist"></iframe></div>'
        return '<div class="soon">♪<p>Playlist coming soon</p><p class="placeholder">[Songs your Tata loved, to be added by family]</p></div>'
    def b_messages():
        if not CFG.get('firebase'): return ''
        return ('<p class="center prose">Recorded messages for James from the people who loved her Tata. Press play to hear them.</p>'
                '<div id="live-messages" class="messages"></div><p class="placeholder" id="messages-empty">[Voice and video messages will appear here]</p>'
                '<details class="formbox" data-tg="message-form submit"><summary class="gbtn">Record a message for James</summary>'
                '<form id="message-form" class="fbform" novalidate>' + HP +
                '<label>Your name<input name="name" required maxlength="80" autocomplete="name"></label>'
                '<label>How you knew Tata (optional)<input name="relationship" maxlength="80"></label>'
                '<div class="recorder"><div class="rec-buttons"><button type="button" class="gbtn ghost" data-rec="audio">🎙 Record voice</button>'
                '<button type="button" class="gbtn ghost" data-rec="video">🎥 Record video</button></div>'
                '<video class="rec-live" playsinline muted hidden></video><p class="rec-status small" aria-live="polite"></p>'
                '<button type="button" class="gbtn rec-stop" hidden>■ Stop</button><div class="rec-preview"></div></div>'
                '<label>…or choose a clip<input type="file" name="clip" accept="audio/*,video/*"></label>'
                '<p class="small">Up to 5 minutes and 100 MB. Messages appear here after James\'s family has listened to them.</p>'
                '<button type="submit" class="gbtn">Send message</button><p class="form-msg" role="status" aria-live="polite"></p></form></details>')
    def b_candles():
        if not CFG.get('firebase'): return ''
        return ('<div class="candles" id="candle-box"><p class="center candle-special" id="candle-special" hidden></p>'
                '<p class="center candle-count" id="candle-count">&nbsp;</p>'
                '<p class="center small candle-year" id="candle-year"></p>'
                '<div class="candle-wall" id="candle-wall" aria-hidden="true"></div>'
                '<form id="candle-form" class="candle-form" novalidate>' + HP +
                '<label>A few words for Tata (optional)<input name="note" maxlength="140" placeholder="Miss you, Jim. Ride on."></label>'
                '<label>Your name (optional)<input name="name" maxlength="60" autocomplete="name"></label>'
                '<button type="submit" class="gbtn candle-btn">🕯 Light a candle</button><p class="form-msg" role="status" aria-live="polite"></p>'
                '<p class="small">Every candle is counted right away. Notes appear after James\'s family has read them.</p></form>'
                '<div class="candle-notes" id="candle-notes"></div></div>'
                '<div class="reminder" data-tg="reminders submit"><h3>A little reminder</h3><p class="small">Would you like a gentle note before Jim\'s birthday and the day we remember him each year? Leave your name and email and we\'ll send a reminder to visit, light a candle or share a memory. Your email stays private with the family.</p>'
                '<form id="reminder-form" class="fbform inline" novalidate>' + HP +
                '<label>Your name<input name="name" required maxlength="80" autocomplete="name"></label>'
                '<label>Email<input type="email" name="email" required maxlength="200" autocomplete="email"></label>'
                '<button type="submit" class="gbtn">Remind me</button><p class="form-msg" role="status" aria-live="polite"></p></form></div>')
    def b_voice():
        if not CFG.get('firebase'): return ''
        return ('<p class="center prose">Your Tata talking, laughing and singing, saved by the people who loved him.</p>'
                '<div id="voice-clips" class="messages"></div>'
                '<div class="soon" id="voice-empty"><span aria-hidden="true">♪</span><p>Do you have a clip of Jim talking, laughing or singing?</p>'
                '<p class="placeholder">Especially “Sugar, Sugar”. Please share it with James: <a href="#messages">record or upload a message</a> or <a href="#photos">add a video</a>, and tell us it\'s Tata\'s voice.</p></div>'
                '<details class="formbox" data-tg="voice-share submit"><summary class="gbtn">Share a recording of Tata\'s voice</summary><form id="voice-share-form" class="fbform" novalidate>' + HP +
                '<label>Your name<input name="name" required maxlength="80" autocomplete="name"></label>'
                '<label>What is in the clip? (optional)<input name="caption" maxlength="300" placeholder="Tata singing Sugar, Sugar at the lake, 2019"></label>'
                '<label>Voice note or video<input type="file" name="clip" required accept="audio/*,video/*"></label>'
                '<p class="small">Up to 100 MB. James\'s family listens to every clip first. With their OK it is added to Tata\'s Voice here, and it is kept safely with the family\'s private recordings of him.</p>'
                '<button type="submit" class="gbtn">Share the recording</button><p class="form-msg" role="status" aria-live="polite"></p></form></details>')
    def b_ask():
        if not CFG.get('firebase'): return ''
        return ('<p class="center prose">Questions James might ask about her Tata. If you know an answer, share it. Answers appear after the family has read them.</p>'
                '<div id="ask-list" class="asklist"><p class="placeholder">[Questions will appear here]</p></div>')
    B = dict(voice=b_voice, ask=b_ask, messages=b_messages, candles=b_candles, potd=b_potd, photos=b_photos, videos=b_videos, memories=b_memories, letters=b_letters, playlist=b_playlist)
    def sec(s):
        inner = B[s['builtin']]() if s.get('builtin') else open(os.path.join(ROOT, s['file'])).read()
        h2 = '' if s.get('builtin') == 'potd' else f'<h2>{e(s["title"])}</h2>'
        return f'<section id="{s["id"]}" data-tg="{s["id"]}">{h2}\n{inner}</section>\n'

    hero = (f'<header class="hero" id="top"><div id="special" class="special" hidden></div><img src="media/full/{feat}.webp" alt="{e(CFG["full_name"])}">'
            f'<div class="eyebrow">{e(CFG.get("eyebrow",""))}</div><h1>{e(CFG["title"])}</h1><div class="subname">{e(CFG["full_name"])}</div><div class="dates">{e(CFG["dates"])}</div>'
            f'<p class="dedication">{e(CFG["dedication"])}</p></header>')
    data = dict(photos=stems, birthday=CFG.get('birthday',''), birthday_note=CFG.get('birthday_note',''), birthday_photo=CFG.get('birthday_photo',''),
                remembrance=CFG.get('remembrance_date',''), remembrance_note=CFG.get('remembrance_note',''), remembrance_photo=CFG.get('remembrance_photo',''))
    js = f'<script>window.SITE={json.dumps(data)};</script><script src="assets/home.js"></script><script src="assets/gallery.js"></script><script src="assets/videos.js"></script>' + fb_js('fb.js')
    home_body = hero + ''.join(sec(s) + (eulogy_invite() if s['id'] == 'about' else '') for s in secs)
    page('index.html', CFG.get('page_title', CFG['title']), navbar(''), home_body, extra_js=js)

    if CFG.get('firebase'):
        k = ('<section class="kitchen-intro"><h2>Tata\'s Cookbook &amp; Sayings</h2><p class="center prose">The dishes he loved to make and eat, and the things he always used to say. Shared by family and friends, for James.</p></section>'
             '<section id="cookbook"><h2>The Cookbook</h2><div id="recipe-list" class="recipes"><p class="placeholder" id="recipes-empty">[Recipes will appear here]</p></div>'
             '<details class="formbox" data-tg="recipe-form submit"><summary class="gbtn">Share a recipe</summary><form id="recipe-form" class="fbform" novalidate>' + HP +
             '<label>Your name<input name="name" required maxlength="80" autocomplete="name"></label>'
             '<label>Recipe name<input name="title" required maxlength="120" placeholder="Tata\'s Saturday pancakes"></label>'
             '<label>Ingredients (one per line)<textarea name="ingredients" required maxlength="5000" rows="6"></textarea></label>'
             '<label>Steps<textarea name="steps" required maxlength="10000" rows="8"></textarea></label>'
             '<label>The story behind it (optional)<textarea name="story" maxlength="3000" rows="4"></textarea></label>'
             + ('<label>A photo (optional)<input type="file" name="photo" accept="image/*"></label>' if CFG.get('uploads_enabled') else '') +
             '<button type="submit" class="gbtn">Send recipe</button><p class="form-msg" role="status" aria-live="polite"></p></form></details></section>'
             '<section id="sayings"><h2>Things Tata Used to Say</h2><div id="saying-list" class="sayings"><p class="placeholder" id="sayings-empty">[Sayings, jokes and nicknames will appear here]</p></div>'
             '<details class="formbox" data-tg="saying-form submit"><summary class="gbtn">Share a saying, joke or nickname</summary><form id="saying-form" class="fbform" novalidate>' + HP +
             '<label>Your name<input name="name" required maxlength="80" autocomplete="name"></label>'
             '<label>What is it?<select name="kind"><option value="saying">Something he always said</option><option value="joke">A joke he told</option><option value="nickname">A nickname</option></select></label>'
             '<label>In his words<textarea name="text" required maxlength="500" rows="3"></textarea></label>'
             '<label>When did he say it? (optional)<input name="context" maxlength="500"></label>'
             '<button type="submit" class="gbtn">Send</button><p class="form-msg" role="status" aria-live="polite"></p></form></details></section>')
        page('kitchen.html', "Tata's Cookbook & Sayings · " + CFG['title'], navbar('index.html'), k, extra_js=fb_js('fb.js'), tg_page='kitchen')

    T = json.load(open(os.path.join(ROOT, 'timeline.json')))
    groups = {}
    for s in stems:
        y = T.get('move', {}).get(s, info.get(s, (None,))[0])
        groups.setdefault(str(y) if y else 'undated', []).append(s)
    markers = {}
    for m in T.get('markers', []): markers.setdefault(str(m['year']), []).append(m['text'])
    years = sorted(set([k for k in groups if k != 'undated'] + list(markers)), key=int)
    tl = '<section class="timeline-intro"><h2>Full Throttle Timeline</h2><p class="center prose">Photos of your Tata arranged by the year they were taken, when the photo file records a date. Milestones come from his obituary.</p></section><div class="timeline">'
    for k in years + (['undated'] if 'undated' in groups else []):
        label = 'Undated memories' if k == 'undated' else k
        era = T.get('eras', {}).get(k)
        tl += f'<div class="tl-item" id="y{k}"><div class="tl-dot"></div><h3>{e(label)}' + (f' <small>· {e(era)}</small>' if era else '') + '</h3>'
        tl += ''.join(f'<p class="milestone">★ {e(t)}</p>' for t in markers.get(k, []))
        if groups.get(k): tl += f'<p class="small">{len(groups[k])} photo{"s" if len(groups[k]) > 1 else ""}</p>' + thumbs(groups[k])
        tl += '</div>'
    tl += '</div>'
    page('timeline.html', 'Full Throttle Timeline · ' + CFG['title'], navbar('index.html'), tl, tg_page='timeline')

    regs = CFG.get('map_regions', [])
    byreg = {r['id']: [s for s in stems if info.get(s, (None, None))[1] == r['id']] for r in regs}
    pins = [dict(id=r['id'], name=r['name'], caption=r['caption'], lat=r['lat'], lon=r['lon'], n=len(byreg[r['id']])) for r in regs]
    mp = '<section><h2>Tata&#39;s Adventure Map</h2><p class="center prose">Places named in your Tata&#39;s story. Tap a pin to see more.</p><div id="map"></div></section>'
    for r in regs:
        ph = byreg[r['id']]
        mp += f'<section id="r-{r["id"]}"><h3 class="center">{e(r["name"])}</h3><p class="center">{e(r["caption"])}</p>'
        mp += (thumbs(ph[:24]) if ph else '<p class="placeholder">[Family can add photos from here]</p>') + '</section>'
    lh = '<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" crossorigin="">'
    lj = f'<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js" crossorigin=""></script><script>window.PINS={json.dumps(pins)};</script><script src="assets/map.js"></script>'
    page('map.html', "Tata's Adventure Map · " + CFG['title'], navbar('index.html'), mp, lh, lj, tg_page='map')
    eulogy_page(navbar)
    write_rules()
    if CFG.get('firebase'):
        adm = admin_html()
        page('admin.html', 'Family Dashboard · ' + CFG['title'], navbar('index.html'), adm, extra_js=fb_js('admin.js').replace('window.FB=', 'window.TOGGLES=' + json.dumps(toggles()) + ';window.FB=', 1))
    print(f'Built: {len(stems)} photos, {len(vstems)} videos; timeline years={len(years)} undated={len(groups.get("undated",[]))}; map=' + ', '.join(f'{k}:{len(v)}' for k, v in byreg.items()))

if __name__ == '__main__': main()
