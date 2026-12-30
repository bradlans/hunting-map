"""Builds legal_light.json from the Michigan DNR's 2026 deer digest: the Zone A hunting hours
table and the zone map (minutes to add per county). Usage: make_light.py deer.html counties.geojson out.json
County outlines: US Census TIGERweb. Check the zones against the DNR map if the DNR redraws it."""
import html, json, re, sys
A = "Presque Isle,Alpena,Alcona,Iosco,Arenac,Bay,Huron,Tuscola,Sanilac,Saginaw,Lapeer,Genesee,St. Clair,Shiawassee,Oakland,Macomb,Livingston,Washtenaw,Wayne,Monroe"
C = "Marquette,Dickinson,Menominee,Alger,Delta,Schoolcraft,Leelanau,Benzie,Manistee,Mason,Oceana,Muskegon,Ottawa,Allegan,Van Buren,Berrien,Cass"
D = "Keweenaw,Houghton,Ontonagon,Gogebic,Iron,Baraga"
zone = {n: z for z, l in (("A", A), ("C", C), ("D", D)) for n in l.split(",")}
s = open(sys.argv[1], encoding="utf8", errors="ignore").read()
s = s[[m.start() for m in re.finditer("Zone A hunting hours table", s)][-1]:]
t = re.sub(r"[|\s]+", " ", html.unescape(re.sub(r"<[^>]+>", "|", s)))
MON = {"Sept": (2026, 9), "Oct": (2026, 10), "Nov": (2026, 11), "Dec": (2026, 12), "Jan": (2027, 1)}
days = {}
for m, d, a, p in re.findall(r"(Sept|Oct|Nov|Dec|Jan)\.? (\d+) (\d+:\d\d) (\d+:\d\d)", t):
    y, mo = MON[m]
    f = lambda x, add: (int(x.split(":")[0]) + add) * 60 + int(x.split(":")[1])
    days["%d-%02d-%02d" % (y, mo, int(d))] = [f(a, 0), f(p, 12)]
assert len(days) == 142, len(days)
counties = []
for f in json.load(open(sys.argv[2], encoding="utf8"))["features"]:
    n, g = f["properties"]["BASENAME"], f["geometry"]
    polys = g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
    counties.append({"n": n, "z": zone.get(n, "B"), "r": [[round(v, 4) for p in ring[0] for v in p] for ring in polys]})
assert len(counties) == 83 and not set(zone) - {c["n"] for c in counties}
json.dump({"source": "Michigan DNR 2026 Deer Hunting Regulations Summary, Zone A hunting hours table", "add": {"A": 0, "B": 6, "C": 12, "D": 18}, "days": days, "counties": counties}, open(sys.argv[3], "w"), separators=(",", ":"))
print(len(days), "days,", {z: sum(c["z"] == z for c in counties) for z in "ABCD"})
