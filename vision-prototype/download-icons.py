"""Download S19 champion 2D icons from MetaTFT CDN for the cross-modal experiment."""
import json, os, urllib.request

PROXY = os.environ.get('HTTPS_PROXY', 'http://127.0.0.1:7890')
outdir = 'vision-prototype/champion-icons'
os.makedirs(outdir, exist_ok=True)
snap = json.load(open('cache/snapshot-v1.json', encoding='utf-8'))
opener = urllib.request.build_opener(
    urllib.request.ProxyHandler({'http': PROXY, 'https': PROXY})
) if PROXY else urllib.request.build_opener()

ok, fail = 0, 0
for c in snap['champions'].values():
    if 'BaronNashor' in c['id']:
        continue
    path = os.path.join(outdir, c['id'] + '.png')
    if os.path.exists(path) and os.path.getsize(path) > 1000:
        ok += 1
        continue
    try:
        req = urllib.request.Request(c['iconUrl'], headers={'User-Agent': 'Mozilla/5.0'})
        with opener.open(req, timeout=30) as r, open(path, 'wb') as f:
            f.write(r.read())
        ok += 1
    except Exception as e:
        fail += 1
        print('FAIL', c['id'], e)
print(f'downloaded/verified {ok}, failed {fail}')
