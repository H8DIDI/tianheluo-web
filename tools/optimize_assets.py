# -*- coding: utf-8 -*-
"""Shrink the images every page loads. Safe to re-run; originals of screenshots are kept.

    python tools/optimize_assets.py

- img/logo-*.svg   : the drop outline is a polyline sampled every ~0.01 px; simplify it (Ramer-Douglas-Peucker,
                     0.15 px tolerance on a 512 box, 1 decimal) - visually identical, ~10x smaller
- wechat-didi-sm.png: 240 px footer QR, re-encoded as a 32-colour palette PNG (rebuilt from wechat-didi.png)
- favicon.ico       : 16/32/48 only (the 256 px layer is never used by browsers for a favicon)
- img/acad/*.png    : WebP copy, at most 1600 px wide (pages reference the .webp)
"""
import os, re, io
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def kb(p):
    return round(os.path.getsize(p) / 1024, 1)


def rdp(pts, eps):
    if len(pts) < 3:
        return pts
    (x1, y1), (x2, y2) = pts[0], pts[-1]
    dx, dy = x2 - x1, y2 - y1
    L = (dx * dx + dy * dy) ** 0.5
    dmax, idx = 0.0, 0
    for i in range(1, len(pts) - 1):
        x, y = pts[i]
        d = abs(dy * x - dx * y + x2 * y1 - y2 * x1) / L if L else ((x - x1) ** 2 + (y - y1) ** 2) ** 0.5
        if d > dmax:
            dmax, idx = d, i
    if dmax <= eps:
        return [pts[0], pts[-1]]
    return rdp(pts[:idx + 1], eps)[:-1] + rdp(pts[idx:], eps)


def fmt(v):
    s = ('%.1f' % v).rstrip('0').rstrip('.')
    return '0' if s in ('-0', '') else s


def simplify_path(d, eps=0.15):
    # only M / L / Z polylines are rewritten; anything else is left untouched
    if re.search(r'[CcSsQqTtAaHhVvml]', d):
        return d
    out = []
    for sub in re.findall(r'M[^M]*', d):
        closed = sub.rstrip().endswith('Z')
        nums = [float(n) for n in re.findall(r'-?\d+(?:\.\d+)?', sub)]
        pts = list(zip(nums[0::2], nums[1::2]))
        if closed and len(pts) > 3:
            # split a closed ring in two so RDP has fixed ends on both halves
            h = len(pts) // 2
            s = rdp(pts[:h + 1], eps)[:-1] + rdp(pts[h:] + [pts[0]], eps)[:-1]
        else:
            s = rdp(pts, eps)
        out.append('M' + ' L'.join('%s %s' % (fmt(x), fmt(y)) for x, y in s) + ('Z' if closed else ''))
    return ''.join(out)


def svgs():
    for fn in ('logo-nav.svg', 'logo-mark.svg', 'logo-small.svg'):
        p = os.path.join(ROOT, 'img', fn)
        if not os.path.exists(p):
            continue
        a = kb(p)
        t = open(p, encoding='utf-8').read()
        t2 = re.sub(r' d="([^"]+)"', lambda m: ' d="%s"' % simplify_path(m.group(1)), t)
        if t2 != t:
            open(p, 'w', encoding='utf-8', newline='\n').write(t2)
        print('%-22s %6s KB -> %6s KB' % (fn, a, kb(p)))


def qr():
    src, dst = os.path.join(ROOT, 'wechat-didi.png'), os.path.join(ROOT, 'wechat-didi-sm.png')
    a = kb(dst)
    im = Image.open(src).convert('RGB').resize((240, 240), Image.LANCZOS)
    im.quantize(colors=32, method=Image.MEDIANCUT, dither=Image.NONE).save(dst, optimize=True)
    print('%-22s %6s KB -> %6s KB' % ('wechat-didi-sm.png', a, kb(dst)))


def favicon():
    p = os.path.join(ROOT, 'favicon.ico')
    a = kb(p)
    im = Image.open(p)
    im.size = max(im.info.get('sizes', {(256, 256)}))
    im = im.convert('RGBA')
    im.save(p, sizes=[(16, 16), (32, 32), (48, 48)])
    print('%-22s %6s KB -> %6s KB' % ('favicon.ico', a, kb(p)))


def screenshots():
    d = os.path.join(ROOT, 'img', 'acad')
    for fn in sorted(os.listdir(d)):
        if not fn.endswith('.png'):
            continue
        p = os.path.join(d, fn)
        im = Image.open(p)
        if im.width > 1600:
            im = im.resize((1600, round(im.height * 1600 / im.width)), Image.LANCZOS)
        w = p[:-4] + '.webp'
        im.save(w, 'WEBP', quality=88, method=6)
        print('%-22s %6s KB -> %6s KB (webp %dx%d)' % (fn, kb(p), kb(w), im.width, im.height))


if __name__ == '__main__':
    svgs(); qr(); favicon(); screenshots()
