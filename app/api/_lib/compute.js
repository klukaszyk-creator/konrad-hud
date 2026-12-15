// Turns stored Garmin summaries into the HUD data shape used by index.html.

const vo2cost = (v) => -4.6 + 0.182258 * v + 0.000104 * v * v;
const pctMax = (t) => 0.8 + 0.1894393 * Math.exp(-0.012778 * t) + 0.2989558 * Math.exp(-0.1932605 * t);
export const vdot = (m, s) => { const t = s / 60; return vo2cost(m / t) / pctMax(t); };
export function predict(V, m) {
  let lo = 60, hi = 40000;
  for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2; if (vdot(m, mid) > V) lo = mid; else hi = mid; }
  return Math.round((lo + hi) / 2);
}
const r1 = (x) => Math.round(x * 10) / 10;
const isoDay = (sec) => new Date(sec * 1000).toISOString().slice(0, 10);
const dms = (s) => Date.parse(`${s}T00:00:00Z`);

export function compute({ activities = {}, metrics = {}, dailies = {} }, today = new Date(), source = 'garmin') {
  const T = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const todayIso = new Date(T).toISOString().slice(0, 10);
  const runs = Object.values(activities)
    .filter((a) => /RUN/i.test(a.activityType || '') && (a.distanceInMeters || 0) >= 1000 && (a.durationInSeconds || 0) > 0)
    .map((a) => {
      const km = a.distanceInMeters / 1000, sec = a.durationInSeconds;
      return {
        date: isoDay((a.startTimeInSeconds || 0) + (a.startTimeOffsetInSeconds || 0)),
        name: a.activityName || 'Bieg', km, sec, pace: sec / km,
        hr: a.averageHeartRateInBeatsPerMinute || null, maxhr: a.maxHeartRateInBeatsPerMinute || null,
      };
    })
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  if (!runs.length) return null;

  const vo2 = Object.entries(metrics).filter(([, v]) => v && v.vo2Max).map(([date, v]) => ({ date, v: +v.vo2Max })).sort((a, b) => (a.date < b.date ? -1 : 1));

  const efforts = runs.filter((r) => r.km >= 4.5 && r.hr && r.hr >= 150).map((r) => ({
    date: r.date, name: r.name, km: Math.round(r.km * 100) / 100, sec: Math.round(r.sec), pace: Math.round(r.pace), hr: r.hr, vdot: r1(vdot(r.km * 1000, r.sec)),
  }));
  // fallback when HR is missing: fastest runs over 4.5 km count as efforts
  if (!efforts.length) {
    const fast = runs.filter((r) => r.km >= 4.5).sort((a, b) => a.pace - b.pace).slice(0, 5);
    for (const r of fast) efforts.push({ date: r.date, name: r.name, km: Math.round(r.km * 100) / 100, sec: Math.round(r.sec), pace: Math.round(r.pace), hr: r.hr, vdot: r1(vdot(r.km * 1000, r.sec)) });
    efforts.sort((a, b) => (a.date < b.date ? -1 : 1));
  }
  const recent = efforts.filter((e) => (T - dms(e.date)) / 864e5 <= 120);
  const best = (recent.length ? recent : efforts).reduce((p, e) => (!p || e.vdot > p.vdot ? e : p), null);
  const vnow = vo2.length ? vo2[vo2.length - 1] : null;
  const dists = [['5K', '5 km', 5000], ['10K', '10 km', 10000], ['HM', 'Półmaraton', 21097.5]];
  const predictions = best ? dists.map(([key, label, m]) => ({
    key, label, garmin: vnow ? predict(vnow.v * 0.95, m) : null, results: predict(best.vdot, m), garmin_prev: null,
  })) : [];

  // months
  const months = [];
  let [y, mo] = runs[0].date.slice(0, 7).split('-').map(Number);
  const lastM = todayIso.slice(0, 7);
  for (let g = 0; g < 240; g++) {
    const k = `${y}-${String(mo).padStart(2, '0')}`;
    const rs = runs.filter((r) => r.date.startsWith(k));
    const km = rs.reduce((s, r) => s + r.km, 0), sec = rs.reduce((s, r) => s + r.sec, 0);
    const easy = rs.filter((r) => r.hr && r.hr >= 118 && r.hr <= 135 && r.pace < 420 && r.km >= 5);
    months.push({ m: k, km: r1(km), n: rs.length, longest: r1(Math.max(0, ...rs.map((r) => r.km))), pace: km ? Math.round(sec / km) : null,
      eff: easy.length ? Math.round(easy.reduce((s, r) => s + 60000 / r.pace / r.hr, 0) / easy.length * 1000) / 1000 : null, easy_n: easy.length });
    if (k >= lastM) break;
    mo++; if (mo > 12) { mo = 1; y++; }
  }
  const monday = T - ((new Date(T).getUTCDay() + 6) % 7) * 864e5;
  const weeks = [];
  for (let i = 15; i >= 0; i--) {
    const s = monday - i * 7 * 864e5, e = s + 7 * 864e5;
    const rs = runs.filter((r) => dms(r.date) >= s && dms(r.date) < e);
    weeks.push({ w: new Date(s).toISOString().slice(0, 10), km: r1(rs.reduce((a, r) => a + r.km, 0)), n: rs.length });
  }
  const win = (a, b) => r1(runs.filter((r) => dms(r.date) > T - a * 864e5 && dms(r.date) <= T - b * 864e5).reduce((s, r) => s + r.km, 0));
  const effM = months.filter((m) => m.eff);

  // records from whole runs (no splits in summaries)
  const bestAt = (lo, hi, m) => {
    const c = runs.filter((r) => r.km >= lo && r.km <= hi);
    if (!c.length) return null;
    const b = c.reduce((p, r) => (r.pace < p.pace ? r : p));
    return Math.round(b.pace * m / 1000);
  };
  const fmt = (s) => { if (s == null) return '—'; const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`; };
  const records = {
    '5K': fmt(bestAt(4.9, 5.5, 5000)), '10K': fmt(bestAt(9.8, 10.8, 10000)), 'HM': fmt(bestAt(20.9, 22, 21097.5)),
    'Najdłuższy': `${r1(Math.max(...runs.map((r) => r.km))).toString().replace('.', ',')} km`,
  };

  // resting HR from dailies
  const rhr = Object.entries(dailies).filter(([, d]) => d && d.restingHeartRateInBeatsPerMinute).map(([date, d]) => ({ date, v: d.restingHeartRateInBeatsPerMinute })).sort((a, b) => (a.date < b.date ? -1 : 1));
  const last30 = rhr.filter((r) => (T - dms(r.date)) / 864e5 <= 30);

  const peak = vo2.length ? vo2.reduce((p, x) => (x.v > p.v ? x : p)) : null;
  const after = peak ? vo2.filter((x) => x.date > peak.date) : [];
  const low = after.length ? after.reduce((p, x) => (x.v < p.v ? x : p)) : peak;

  return {
    source, updated: todayIso, pred_a_label: 'Z VO2max',
    vo2, vo2_now: vnow, vo2_peak: peak, vo2_low: low,
    rhr: rhr.length ? { now: rhr[rhr.length - 1].v, avg30: last30.length ? Math.round(last30.reduce((s, r) => s + r.v, 0) / last30.length) : null, series: rhr.slice(-90) } : null,
    records, predictions, vdot: best ? best.vdot : null, vdot_from: best, need_vdot: null,
    efforts, months, weeks, km28: win(28, 0), prev28: win(56, 28), this_week: weeks[15].km,
    avg4: r1(weeks.slice(11, 15).reduce((s, w) => s + w.km, 0) / 4),
    eff_now: effM.length ? effM[effM.length - 1] : null, eff_best: effM.length ? effM.reduce((p, m) => (m.eff > p.eff ? m : p)) : null,
    recent: runs.slice(-8).reverse().map((r) => ({ date: r.date, name: r.name, km: Math.round(r.km * 100) / 100, sec: Math.round(r.sec), pace: Math.round(r.pace), hr: r.hr })),
    totals: { km: Math.round(runs.reduce((s, r) => s + r.km, 0)), n: runs.length, first: runs[0].date },
  };
}
