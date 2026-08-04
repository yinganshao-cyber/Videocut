import json, os, glob, urllib.request, urllib.parse
from mutagen.mp3 import MP3

BASE = 'D:/Videocut/voices/_bc_work'
VOICE = 'C:/Users/0926/Downloads/语音.mp3'
SRT = 'D:/Videocut/voices/香港身份优势_对齐.srt'
HOST = 'http://127.0.0.1:8010'


def parse_srt(path):
    segs = []
    with open(path, encoding='utf-8') as f:
        txt = f.read()
    for b in [x.strip() for x in txt.split('\n\n') if x.strip()]:
        lines = b.split('\n')
        idx = next((i for i, l in enumerate(lines) if '-->' in l), None)
        if idx is None:
            continue
        a, c = lines[idx].split('-->')

        def t2s(s):
            s = s.strip().replace(',', '.')
            h, m, sec = s.split(':')
            return int(h) * 3600 + int(m) * 60 + float(sec)
        segs.append({'start': round(t2s(a), 3), 'end': round(t2s(c), 3),
                     'text': ' '.join(lines[idx + 1:]).strip()})
    return segs


def upload(path, kind, ext):
    with open(path, 'rb') as f:
        data = f.read()
    url = HOST + '/api/broadcast/upload?kind=%s&ext=%s' % (kind, ext)
    req = urllib.request.Request(url, data=data, method='POST')
    req.add_header('Content-Type', 'application/octet-stream')
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.loads(r.read().decode('utf-8'))


dur = round(MP3(VOICE).info.length, 3)
segs = parse_srt(SRT)
print('duration=%.3f  segments=%d' % (dur, len(segs)))

# 上传语音
vj = upload(VOICE, 'voice', 'mp3')
print('voice ->', vj.get('name'))
voice_url = vj['url']

# 上传 5 张配图（顺序 1..5 对应字幕段 1..5）
img_urls = []
for d in ['1', '2', '3', '4', '5']:
    p = os.path.join(BASE, d)
    f = sorted(glob.glob(os.path.join(p, '*_crop95_topleft.png')))[0]
    j = upload(f, 'image', 'png')
    img_urls.append(j['url'])
    print('img %s ->' % d, j.get('name'))

# 视频轨：每段字幕配一张图，紧接排布（无空隙），默认无转场
video = []
for i, seg in enumerate(segs):
    end = segs[i + 1]['start'] if i + 1 < len(segs) else dur
    video.append({
        'id': 'c%d' % (i + 1), 'track': 'video', 'kind': 'image', 'src': img_urls[i],
        'label': '配图%d' % (i + 1), 'start': seg['start'], 'end': round(end, 3),
        'effectIn': 'none', 'effectOut': 'none',
        'transform': {'x': 0, 'y': 0, 'scale': 1, 'rot': 0}
    })

voice = [{
    'id': 'cv', 'track': 'voice', 'kind': 'voice', 'src': voice_url, 'label': '语音.mp3',
    'start': 0, 'end': round(dur, 3), 'effectIn': 'fade', 'effectOut': 'fade'
}]

subtitle = []
for i, seg in enumerate(segs):
    subtitle.append({
        'id': 'cs%d' % (i + 1), 'track': 'subtitle', 'kind': 'subtitle', 'text': seg['text'],
        'start': seg['start'], 'end': seg['end'], 'effectIn': 'fade', 'effectOut': 'fade',
        'style': {'font': 0.045, 'color': '#ffffff', 'bg': 'rgba(0,0,0,0.45)',
                  'align': 'center', 'x': 0.5, 'y': 0.82, 'scale': 1}
    })

S = {
    'name': '香港身份优势播报', 'width': 1080, 'height': 1920,
    'tracks': {'video': video, 'audio': [], 'voice': voice, 'subtitle': subtitle},
    'duration': round(dur, 3), 'playhead': 0, 'playing': False, 'selected': None
}

name = '香港身份优势播报.json'
url = HOST + '/api/broadcast/project?name=' + urllib.parse.quote(name)
body = json.dumps(S, ensure_ascii=False).encode('utf-8')
req = urllib.request.Request(url, data=body, method='PUT')
req.add_header('Content-Type', 'application/json')
req.add_header('Content-Length', str(len(body)))
try:
    with urllib.request.urlopen(req, timeout=30) as r:
        print('save ->', r.read().decode('utf-8'))
    print('DONE 工程已保存，可在播报模式打开编辑。')
except urllib.error.HTTPError as e:
    print('PUT FAILED', e.code, e.reason)
    try:
        print('body:', e.read().decode('utf-8'))
    except Exception:
        pass
