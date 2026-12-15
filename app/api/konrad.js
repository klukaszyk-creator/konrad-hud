import { ownerUser, sendJSON, loadJSON, accessToken, requestBackfill, garminGet, GARMIN } from './_lib/core.js';
import { compute } from './_lib/compute.js';
import snap from './_lib/konrad-data.js';

// Konrad's private HUD, only for the owner's session.
// Live data comes from Garmin pushes stored for the owner; the curated snapshot is the fallback
// and keeps the parts Garmin's API doesn't provide (goal, assessment).
export default async function handler(req, res) {
  const uid = ownerUser(req);
  if (!uid) return sendJSON(res, 401, { error: 'owner_only' });
  res.setHeader('cache-control', 'private, no-store');
  let note = null;
  if (req.method === 'POST') {
    // "Odśwież dane": ask Garmin to push the last 7 days again (arrives through the webhook).
    try {
      const t = await accessToken(uid);
      note = t ? await requestBackfill(t, 7) : ['no_token'];
      if (t) {
        // Diagnostics for a failing backfill: granted permissions and Garmin's error text.
        const perm = await garminGet(`${GARMIN.api}/user/permissions`, t);
        const now = Math.floor(Date.now() / 1000);
        const probe = await garminGet(`${GARMIN.api}/backfill/activities?summaryStartTimeInSeconds=${now - 3 * 86400}&summaryEndTimeInSeconds=${now}`, t);
        console.log('konrad diag', JSON.stringify({ permissions: perm.status, perm: perm.data, probe: probe.status, body: typeof probe.data === 'string' ? probe.data.slice(0, 300) : probe.data }));
      }
    }
    catch (e) { note = ['error']; console.error('konrad refresh failed', e && e.message); }
    console.log('konrad refresh', JSON.stringify(note));
  }
  let data = snap;
  try {
    const [activities, metrics, dailies] = await Promise.all([
      loadJSON(uid, 'activities', {}), loadJSON(uid, 'metrics', {}), loadJSON(uid, 'dailies', {}),
    ]);
    const live = compute({ activities, metrics, dailies }, new Date(), 'garmin');
    console.log('konrad live', JSON.stringify({ activities: Object.keys(activities).length, metrics: Object.keys(metrics).length, dailies: Object.keys(dailies).length, runs: live && live.totals.n, last: live && live.recent[0] && live.recent[0].date }));
    if (live && live.totals.n >= snap.totals.n * 0.8) {
      const goalDay = Date.parse(`${snap.goal.date}T00:00:00Z`);
      const today = Date.parse(`${live.updated}T00:00:00Z`);
      data = { ...live, athlete: snap.athlete, goal: snap.goal, days_to_goal: Math.max(0, Math.round((goalDay - today) / 864e5)), need_vdot: snap.need_vdot, verdict: snap.verdict, garmin: snap.garmin, status: snap.status };
    }
  } catch (e) {
    console.error('konrad live failed', e && e.message);
  }
  sendJSON(res, 200, note ? { ...data, refresh: note } : data);
}
