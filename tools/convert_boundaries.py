"""Victorian Legislative Assembly district boundaries (VEC / Vicmap Admin, CC BY 4.0) -> data/districts.json
Usage: python -I tools/convert_boundaries.py <folder with STATE_ASSEMBLY_2022.shp/.dbf> [tolerance_degrees]
Pure Python: reads polygon shapefiles directly, thins the outlines with Douglas-Peucker and writes compact JSON."""
import json, struct, sys, os, math

src = sys.argv[1]
tol = float(sys.argv[2]) if len(sys.argv) > 2 else 0.0006
base = os.path.join(src, 'STATE_ASSEMBLY_2022')


def read_dbf(path):
    with open(path, 'rb') as f:
        d = f.read()
    n, hlen, rlen = struct.unpack('<xxxxIHH', d[:12])
    fields, pos = [], 32
    while d[pos] != 0x0D:
        name = d[pos:pos + 11].split(b'\0')[0].decode('latin-1')
        flen = d[pos + 16]
        fields.append((name, flen)); pos += 32
    rows = []
    for i in range(n):
        rec = d[hlen + i * rlen: hlen + (i + 1) * rlen]
        off, row = 1, {}
        for name, flen in fields:
            row[name] = rec[off:off + flen].decode('utf-8', 'replace').strip(); off += flen
        rows.append(row)
    return rows


def read_shp(path):
    with open(path, 'rb') as f:
        d = f.read()
    pos, shapes = 100, []
    while pos < len(d):
        _, clen = struct.unpack('>ii', d[pos:pos + 8]); pos += 8
        rec = d[pos:pos + clen * 2]; pos += clen * 2
        st = struct.unpack('<i', rec[:4])[0]
        if st == 0:
            shapes.append([]); continue
        nparts, npts = struct.unpack('<ii', rec[36:44])
        parts = list(struct.unpack('<%di' % nparts, rec[44:44 + 4 * nparts]))
        p0 = 44 + 4 * nparts
        pts = struct.unpack('<%dd' % (2 * npts), rec[p0:p0 + 16 * npts])
        pts = [(pts[2 * i], pts[2 * i + 1]) for i in range(npts)]
        parts.append(npts)
        shapes.append([pts[parts[i]:parts[i + 1]] for i in range(nparts)])
    return shapes


def dp(pts, eps):
    if len(pts) < 3: return pts
    keep = [False] * len(pts); keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        (ax, ay), (bx, by) = pts[a], pts[b]
        dx, dy = bx - ax, by - ay
        L = math.hypot(dx, dy) or 1e-12
        best, bi = 0, -1
        for i in range(a + 1, b):
            px, py = pts[i]
            dist = abs(dy * (px - ax) - dx * (py - ay)) / L if (dx or dy) else math.hypot(px - ax, py - ay)
            if dist > best: best, bi = dist, i
        if best > eps and bi > 0:
            keep[bi] = True; stack.append((a, bi)); stack.append((bi, b))
    return [p for p, k in zip(pts, keep) if k]


def area(r):
    return sum(r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1] for i in range(len(r) - 1)) / 2


rows, shapes = read_dbf(base + '.dbf'), read_shp(base + '.shp')
out, total = [], 0
for row, rings in zip(rows, shapes):
    keep = []
    for r in rings:
        a = area(r)
        if abs(a) < tol * tol * 3: continue                      # specks smaller than a few pixels
        s = dp(r, tol)
        if len(s) >= 4: keep.append([[round(x, 4), round(y, 4)] for x, y in s]); total += len(s)
    name = row.get('DISTRICT') or row.get('DIST_LABEL')
    out.append({'name': name.title() if name.isupper() else name, 'region': (row.get('REGION') or '').title(), 'rings': keep})
out.sort(key=lambda d: d['name'])
os.makedirs('data', exist_ok=True)
with open('data/districts.json', 'w', encoding='utf-8') as f:
    json.dump(out, f, separators=(',', ':'), ensure_ascii=False)
print(len(out), 'districts,', total, 'points,', os.path.getsize('data/districts.json'), 'bytes')
print([d['name'] for d in out])
