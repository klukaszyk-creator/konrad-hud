"""Merge a nightly Garmin pull (incoming/<date>.json) into the HUD inputs and rebuild konrad-data.js.

incoming JSON (all keys optional except date):
{"date":"YYYY-MM-DD",
 "runs":[{"date","name","km","sec","hr","maxhr","gain","aero","anaero","label","load","cad","gct","vo","stride"}],
 "vo2":[{"date","v"}], "race":{"5K","10K","HM","M"}, "lt":{"date","pace","hr"},
 "load":[{"date","atl","ctl","acwr","s"}],
 "status":{"label","acute","chronic","ratio","load_low","load_high","load_anaer","balance_key"},
 "hrv":[{"date","v","w","s"}], "bb":[{"date","charged","drained","sleep"}], "rhr":[{"date","v"}]}
"""
import csv, json, sys, subprocess, os
ROOT = os.path.dirname(os.path.abspath(__file__))
inc = json.load(open(sys.argv[1]))
day = inc["date"]

def upsert(lst, items, key="date", keep=None):
    m = {x[key]: x for x in lst}
    for it in items: m[it[key]] = {**m.get(it[key], {}), **it}
    out = sorted(m.values(), key=lambda x: x[key])
    return out[-keep:] if keep else out

# runs.csv
rows = list(csv.DictReader(open(f"{ROOT}/runs.csv")))
seen = {(r["date"], round(float(r["km"]), 2)) for r in rows}
added = 0
for r in inc.get("runs", []):
    k = (r["date"], round(r["km"], 2))
    if k in seen: continue
    rows.append({"date": r["date"], "km": f'{r["km"]:.3f}', "sec": f'{r["sec"]:.1f}', "hr": r["hr"], "maxhr": r["maxhr"], "gain": r.get("gain", 0), "name": r["name"]})
    seen.add(k); added += 1
rows.sort(key=lambda r: r["date"])
with open(f"{ROOT}/runs.csv", "w", newline="") as f:
    w = csv.DictWriter(f, fieldnames=["date", "km", "sec", "hr", "maxhr", "gain", "name"]); w.writeheader(); w.writerows(rows)

# vo2.csv (only real measurements)
vo2 = {r["date"]: r["vo2"] for r in csv.DictReader(open(f"{ROOT}/vo2.csv"))}
for p in inc.get("vo2", []): vo2[p["date"]] = str(p["v"])
with open(f"{ROOT}/vo2.csv", "w") as f:
    f.write("date,vo2\n" + "".join(f"{d},{v}\n" for d, v in sorted(vo2.items())))

# snapshot
snap = json.load(open(f"{ROOT}/garmin_snapshot.json"))
snap["updated"] = day
BAL = {"HIGH_AEROBIC_OVERAGE": "Przewaga wysokiej intensywności tlenowej. Brakuje spokojnej bazy.",
       "AEROBIC_LOW_SHORTAGE": "Brakuje spokojnej bazy tlenowej.", "AEROBIC_HIGH_SHORTAGE": "Brakuje treningów progowych i tempowych.",
       "ANAEROBIC_SHORTAGE": "Brakuje krótkich, bardzo szybkich odcinków.", "BALANCED": "Obciążenie zrównoważone."}
LBL = {"PRODUCTIVE": "Produktywny", "MAINTAINING": "Utrzymanie", "PEAKING": "Szczyt formy", "RECOVERY": "Regeneracja",
       "UNPRODUCTIVE": "Bezproduktywny", "OVERREACHING": "Przemęczenie", "DETRAINING": "Spadek formy", "STRAINED": "Przeciążenie"}
if inc.get("race"):
    r = inc["race"]; snap["garmin_predictions"] = r
    h = [x for x in snap.get("prediction_history", []) if x["date"] != day]
    snap["prediction_history"] = h + [{"date": day, "5K": r["5K"], "10K": r["10K"], "HM": r["HM"]}]
if inc.get("status"):
    s = inc["status"]
    snap["status"] = {"label": LBL.get(s["label"], s["label"]), "acute": s["acute"], "chronic": s["chronic"], "ratio": s["ratio"],
                      "acwr": "optymalnie" if 0.8 <= s["ratio"] <= 1.5 else ("za wysoko" if s["ratio"] > 1.5 else "nisko"),
                      "load_low": round(s["load_low"]), "load_high": round(s["load_high"]), "load_anaer": round(s["load_anaer"]),
                      "balance": BAL.get(s.get("balance_key"), snap["status"].get("balance", "")), "date": day}
json.dump(snap, open(f"{ROOT}/garmin_snapshot.json", "w"), ensure_ascii=False, indent=1)

# garmin metrics
g = json.load(open(f"{ROOT}/garmin_metrics.json"))
g["as_of"] = day
if inc.get("race"): g["race"] = {**inc["race"], "date": day}
if inc.get("lt"):
    lt = inc["lt"]; g["lt"]["history"] = upsert(g["lt"]["history"], [lt])
    last = g["lt"]["history"][-1]; g["lt"].update({"pace": last["pace"], "hr": last["hr"], "date": last["date"]})
if inc.get("load"):
    g["acwr"] = upsert(g["acwr"], [{k: x[k] for k in ("date", "atl", "ctl", "acwr")} for x in inc["load"]], keep=70)
    g["status_hist"] = upsert(g["status_hist"], [{"date": x["date"], "s": x["s"]} for x in inc["load"]], keep=70)
    g["acwr_date"] = g["acwr"][-1]["date"]
runs = inc.get("runs", [])
g["te"] = upsert(g["te"], [{k: r[k] for k in ("date", "name", "aero", "anaero", "label", "load")} for r in runs if "aero" in r], key="date", keep=12)
g["dyn"] = upsert(g["dyn"], [{"date": r["date"], "name": r["name"], "km": round(r["km"], 2), "pace": round(r["sec"] / r["km"]), "cad": r["cad"], "gct": r["gct"], "vo": r["vo"], "stride": r["stride"]} for r in runs if "cad" in r], key="date", keep=12)
g["hrv"] = upsert(g["hrv"], inc.get("hrv", []), keep=30)
g["bb"] = upsert(g["bb"], inc.get("bb", []), keep=21)
g["rhr"] = upsert(g["rhr"], inc.get("rhr", []), keep=30)
json.dump(g, open(f"{ROOT}/garmin_metrics.json", "w"), ensure_ascii=False, indent=1)

# rebuild
subprocess.run([sys.executable, f"{ROOT}/build.py"], check=True)
d = json.loads(open(f"{ROOT}/vercel/data.js").read()[len("window.HUD_DATA="):].rstrip().rstrip(";"))
prev = open(f"{ROOT}/app/api/_lib/konrad-data.js").read().split("export default ", 1)[1].rstrip().rstrip(";")
d["source"] = "demo"; d["verdict"] = json.loads(prev).get("verdict")
open(f"{ROOT}/app/api/_lib/konrad-data.js", "w").write("// Konrad's HUD snapshot. Served only through /api/konrad to the owner.\nexport default " + json.dumps(d, ensure_ascii=False, separators=(",", ":")) + ";\n")
print(f"updated {day}: +{added} runs, total {d['totals']['n']}, last run {d['recent'][0]['date']} {d['recent'][0]['name']}")
