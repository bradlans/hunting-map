"""Packs the map's public land files into one small binary the phone can scan quickly.
Usage: make_land.py out.bin public_land.js [more.js]"""
import json, struct, sys
out, n = bytearray(), 0
s = lambda t: (lambda b: struct.pack(">H", len(b)) + b)(str(t or "").encode("utf8")[:200])
q = lambda v: round(v * 1e5)
for path in sys.argv[2:]:
    txt = open(path, encoding="utf8").read()
    for f in json.loads(txt[txt.index("{"):].rstrip().rstrip(";"))["features"]:
        p, g = f["properties"], f["geometry"]
        polys = g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
        # One record per polygon, so a forest spread over the state only loads its nearby pieces.
        for poly in polys:
            xs, ys = [c[0] for c in poly[0]], [c[1] for c in poly[0]]
            body = struct.pack(">H", len(poly)) + b"".join(struct.pack(">I", len(r)) + b"".join(struct.pack(">ii", q(c[0]), q(c[1])) for c in r) for r in poly)
            out += struct.pack(">iiii", q(min(xs)), q(min(ys)), q(max(xs)), q(max(ys))) + s(p.get("c")) + s(p.get("n")) + s(p.get("a")) + struct.pack(">f", p.get("ac") or 0) + struct.pack(">I", len(body)) + body
            n += 1
open(sys.argv[1], "wb").write(struct.pack(">I", n) + out)
print(n, "polygons,", len(out) // 1024, "KB")
