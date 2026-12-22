"""Step 2: locate the showcased 3D champion in each labelled video frame.

The video marks the demo champion with a health bar carrying 3 identical blue item icons.
We detect one of those item icons via template matching and crop a 200x200 box around it.
"""
import json, os, shutil, math
import cv2
import numpy as np

def imwrite_unicode(path, img, quality=None):
    """cv2.imwrite does not handle non-ASCII Windows paths reliably; write via imencode."""
    ext = os.path.splitext(path)[1]
    params = [int(cv2.IMWRITE_JPEG_QUALITY), quality] if quality is not None else []
    ok, buf = cv2.imencode(ext, img, params)
    if not ok:
        raise RuntimeError(f'encode failed: {path}')
    with open(path, 'wb') as fh:
        fh.write(buf.tobytes())


BASE = r'E:\projects\tft-helper\vision-prototype'
FRAME_DIR = os.path.join(BASE, 'frames2s')
UNIT_DIR = os.path.join(BASE, 'unit-crops')
ICON_DIR = os.path.join(BASE, 'icon-crops')
TPL_DIR = os.path.join(BASE, 'templates')
META_DIR = os.path.join(BASE, 'tmp-crops')
for d in (UNIT_DIR, ICON_DIR, TPL_DIR):
    os.makedirs(d, exist_ok=True)

# 1) Load records and group consecutive labelled frames of the same champion name.
raw = json.load(open(os.path.join(BASE, 'segments_raw.json'), encoding='utf-8'))
records = raw['records']
labelled = [r for r in records if r.get('label')]

segments = []
cur = None
for r in labelled:
    name = r['label']['name']
    if cur and cur['name'] == name and r['frame'] - cur['frames'][-1]['frame'] <= 2:
        cur['frames'].append(r)
        continue
    if cur:
        segments.append(cur)
    cur = {'name': name, 'cost': r['label'].get('cost'), 'frames': [r], 'ids': r['label'].get('ids', [])}
if cur:
    segments.append(cur)

for i, s in enumerate(segments):
    s['index'] = i
    s['startTime'] = s['frames'][0]['time']
    s['endTime'] = s['frames'][-1]['time']

# 2) Build the single-item template from the first sample frame (3 identical blue item icons).
ref = cv2.imread(os.path.join(BASE, 'frames', 't145.jpg'))
tpl = ref[354:372, 735:753]
tpl_path = os.path.join(TPL_DIR, 'item_icon_anchor.png')
cv2.imwrite(tpl_path, tpl)
print('anchor template shape:', tpl.shape)

scales = [0.92, 0.96, 1.0, 1.04, 1.08, 1.12, 1.16]
ROI = (520, 80, 1280, 660)  # right-side gameplay area
THRESHOLD = 0.70

crops = []
icon_samples = []
coverage = []
for s in segments:
    slug = f"{s['index']:02d}_{s['name']}".replace('/', '_')
    kept = 0
    for fr in s['frames']:
        img_path = os.path.join(FRAME_DIR, fr['file'])
        img = cv2.imread(img_path)
        if img is None:
            continue
        rx1, ry1, rx2, ry2 = ROI
        roi = img[ry1:ry2, rx1:rx2]
        best = (-1, None)
        for sc in scales:
            t = cv2.resize(tpl, None, fx=sc, fy=sc, interpolation=cv2.INTER_AREA)
            res = cv2.matchTemplate(roi, t, cv2.TM_CCOEFF_NORMED)
            _, mx, _, mxl = cv2.minMaxLoc(res)
            if mx > best[0]:
                best = (mx, (mxl[0] + rx1, mxl[1] + ry1, sc))
        score, (ix, iy, sc) = best
        if score < THRESHOLD:
            continue
        # The match may be any one of the 3 icons; assume the matched icon is near the row center.
        cx = ix + 20
        cy = iy + 8
        left = max(512, min(1280 - 200, cx - 100))
        top = max(60, min(720 - 200, cy - 55))
        crop = img[top:top + 200, left:left + 200]
        if crop.shape[0] != 200 or crop.shape[1] != 200:
            continue
        out_name = f"{slug}_t{int(fr['time']):04d}.jpg"
        out_path = os.path.join(UNIT_DIR, out_name)
        imwrite_unicode(out_path, crop, 92)
        crops.append({
            'file': out_name,
            'segment': s['index'],
            'name': s['name'],
            'cost': s.get('cost'),
            'ids': s.get('ids', []),
            'time': fr['time'],
            'frame': fr['frame'],
            'anchor': [ix, iy, round(sc, 2)],
            'score': round(float(score), 3),
            'box': [left, top, 200, 200],
        })
        kept += 1
    coverage.append({'segment': s['index'], 'name': s['name'], 'frames': len(s['frames']), 'crops': kept, 'start': s['startTime'], 'end': s['endTime']})
    # 3) Save one clean-left hex icon sample per segment for cross-modal testing.
    first = s['frames'][0]
    img = cv2.imread(os.path.join(FRAME_DIR, first['file']))
    if img is not None:
        icon_crop = img[165:238, 52:142]  # upper hexagon area, avoids the name text at the bottom
        icon_name = f"{slug}.jpg"
        imwrite_unicode(os.path.join(ICON_DIR, icon_name), icon_crop, 95)
        icon_samples.append({'file': icon_name, 'segment': s['index'], 'name': s['name'], 'cost': s.get('cost'), 'time': first['time']})

json.dump({'segments': [{'index': s['index'], 'name': s['name'], 'cost': s.get('cost'), 'ids': s.get('ids', []), 'startTime': s['startTime'], 'endTime': s['endTime'], 'frames': len(s['frames'])} for s in segments],
           'crops': crops, 'icons': icon_samples, 'coverage': coverage},
          open(os.path.join(UNIT_DIR, 'crops.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)

print(f'segments={len(segments)} crops={len(crops)} iconSamples={len(icon_samples)}')
print('coverage (segments with >=1 crop):', sum(1 for c in coverage if c['crops'] > 0), '/', len(coverage))
for c in coverage:
    if c['crops'] == 0:
        print('  NO CROP:', c['segment'], c['name'], f"t={c['start']}-{c['end']}", 'frames=', c['frames'])
