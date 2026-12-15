"""Build the running HUD: reads Garmin snapshot files, computes metrics, writes dist/index.html."""
import csv, json, math, datetime as dt
from collections import defaultdict

ROOT = "/home/claude/hud"
snap = json.load(open(f"{ROOT}/garmin_snapshot.json"))
TODAY = dt.date.fromisoformat(snap["updated"])

runs = []
for r in csv.DictReader(open(f"{ROOT}/runs.csv")):
    km = float(r["km"]); sec = float(r["sec"])
    if km < 1:
        continue
    runs.append({"date": r["date"], "km": km, "sec": sec, "hr": int(r["hr"]), "maxhr": int(r["maxhr"]),
                 "gain": int(r["gain"]), "name": r["name"], "pace": sec / km})
runs.sort(key=lambda r: r["date"])
vo2 = [{"date": r["date"], "v": float(r["vo2"])} for r in csv.DictReader(open(f"{ROOT}/vo2.csv"))]

# --- VDOT (Daniels) ---
def _vo2(v): return -4.60 + 0.182258 * v + 0.000104 * v * v
def _pct(t): return 0.8 + 0.1894393 * math.exp(-0.012778 * t) + 0.2989558 * math.exp(-0.1932605 * t)
def vdot(dist_m, sec): t = sec / 60; return _vo2(dist_m / t) / _pct(t)
def predict(V, dist_m):
    lo, hi = 60.0, 40000.0
    for _ in range(80):
        m = (lo + hi) / 2
        lo, hi = (m, hi) if vdot(dist_m, m) > V else (lo, m)
    return round(m)

d = lambda s: dt.date.fromisoformat(s)

# --- efforts (races / hard tests) ---
efforts = []
for r in runs:
    if r["km"] >= 4.5 and r["hr"] >= 150:
        name = snap["efforts_override"].get(r["date"], r["name"])
        efforts.append({"date": r["date"], "name": name, "km": round(r["km"], 2), "sec": round(r["sec"]),
                        "pace": round(r["pace"]), "hr": r["hr"], "vdot": round(vdot(r["km"] * 1000, r["sec"]), 1)})
recent = [e for e in efforts if (TODAY - d(e["date"])).days <= 120]
best = max(recent or efforts, key=lambda e: e["vdot"])
V = best["vdot"]
gp = snap["garmin_predictions"]
predictions = []
for key, label, meters in [("5K", "5 km", 5000), ("10K", "10 km", 10000), ("HM", "Półmaraton", 21097.5)]:
    hist = [h[key] for h in snap["prediction_history"] if key in h]
    predictions.append({"key": key, "label": label, "garmin": gp[key], "results": predict(V, meters),
                        "garmin_prev": hist[-2] if len(hist) > 1 else None})
need_vdot = round(vdot(5000, snap["goal"]["target_s"]), 1)

# --- months ---
months = []
first = d(runs[0]["date"]).replace(day=1)
cur = first
while cur <= TODAY:
    k = cur.strftime("%Y-%m")
    rs = [r for r in runs if r["date"].startswith(k)]
    km = sum(r["km"] for r in rs); sec = sum(r["sec"] for r in rs)
    easy = [r for r in rs if 118 <= r["hr"] <= 135 and r["pace"] < 420 and r["km"] >= 5]
    months.append({"m": k, "km": round(km, 1), "n": len(rs), "longest": round(max([r["km"] for r in rs] or [0]), 1),
                   "pace": round(sec / km) if km else None,
                   "eff": round(sum(60000 / r["pace"] / r["hr"] for r in easy) / len(easy), 3) if easy else None,
                   "easy_n": len(easy)})
    cur = (cur.replace(day=28) + dt.timedelta(days=4)).replace(day=1)

# --- weeks (last 16, Monday start) ---
monday = TODAY - dt.timedelta(days=TODAY.weekday())
weeks = []
for i in range(15, -1, -1):
    s = monday - dt.timedelta(weeks=i); e = s + dt.timedelta(days=7)
    rs = [r for r in runs if s <= d(r["date"]) < e]
    weeks.append({"w": s.isoformat(), "km": round(sum(r["km"] for r in rs), 1), "n": len(rs)})

def window(a, b): return round(sum(r["km"] for r in runs if TODAY - dt.timedelta(days=a) < d(r["date"]) <= TODAY - dt.timedelta(days=b)), 1)
km28, prev28 = window(28, 0), window(56, 28)
this_week = weeks[-1]["km"]
avg4 = round(sum(w["km"] for w in weeks[-5:-1]) / 4, 1)

peak = max(vo2, key=lambda x: x["v"])
low = min([x for x in vo2 if x["date"] > peak["date"]] or [peak], key=lambda x: x["v"])
now = vo2[-1]

eff_months = [m for m in months if m["eff"]]
data = {
    "updated": snap["updated"], "athlete": snap["athlete"], "goal": snap["goal"],
    "days_to_goal": (d(snap["goal"]["date"]) - TODAY).days,
    "vo2": vo2, "vo2_now": now, "vo2_peak": peak, "vo2_low": low,
    "status": snap["status"], "records": snap["records"], "garmin": json.load(open(f"{ROOT}/garmin_metrics.json")),
    "predictions": predictions, "vdot": V, "vdot_from": best, "need_vdot": need_vdot,
    "efforts": sorted(efforts, key=lambda e: e["date"]),
    "months": months, "weeks": weeks, "km28": km28, "prev28": prev28, "this_week": this_week, "avg4": avg4,
    "eff_now": eff_months[-1] if eff_months else None, "eff_best": max(eff_months, key=lambda m: m["eff"]) if eff_months else None,
    "recent": [{"date": r["date"], "name": r["name"], "km": round(r["km"], 2), "sec": round(r["sec"]), "pace": round(r["pace"]), "hr": r["hr"]} for r in runs[-8:]][::-1],
    "totals": {"km": round(sum(r["km"] for r in runs)), "n": len(runs), "first": runs[0]["date"]},
}
json.dump(data, open(f"{ROOT}/dist/data.json", "w"), ensure_ascii=False, indent=1)
tpl = open(f"{ROOT}/template.html", encoding="utf-8").read()
open(f"{ROOT}/dist/index.html", "w", encoding="utf-8").write(tpl.replace("/*__DATA__*/null", json.dumps(data, ensure_ascii=False)))
print("ok", len(runs), "runs; VDOT", V, "from", best["date"], "; km28", km28, "prev", prev28, "; week", this_week, "avg4", avg4)
print([(p["key"], p["garmin"], p["results"]) for p in predictions], "need", need_vdot)

# Vercel build: index.html + data.js
import os
os.makedirs(f"{ROOT}/vercel", exist_ok=True)
open(f"{ROOT}/vercel/index.html", "w", encoding="utf-8").write(open(f"{ROOT}/template_vercel.html", encoding="utf-8").read())
open(f"{ROOT}/vercel/data.js", "w", encoding="utf-8").write("window.HUD_DATA=" + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n")
