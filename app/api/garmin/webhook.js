// Single endpoint for every Garmin push/ping notification type.
import { loadJSON, saveJSON, deleteUser, accessToken, garminGet } from '../_lib/core.js';

const KEEP_ACT = ['summaryId', 'activityId', 'activityName', 'activityType', 'startTimeInSeconds', 'startTimeOffsetInSeconds', 'durationInSeconds',
  'distanceInMeters', 'averageHeartRateInBeatsPerMinute', 'maxHeartRateInBeatsPerMinute', 'totalElevationGainInMeters', 'averageSpeedInMetersPerSecond'];
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));

// Resolve a list of notification items into summaries (push = items themselves, ping = fetch callbackURL).
async function resolve(items) {
  const out = [];
  for (const it of items || []) {
    if (it && it.callbackURL) {
      try {
        const token = await accessToken(it.userId);
        if (!token) continue;
        const r = await garminGet(it.callbackURL, token);
        if (Array.isArray(r.data)) for (const s of r.data) out.push({ ...s, userId: s.userId || it.userId });
      } catch (e) { console.error('ping fetch failed', e && e.message); }
    } else if (it) out.push(it);
  }
  return out;
}
const byUser = (list) => list.reduce((m, s) => { if (s.userId) (m[s.userId] ||= []).push(s); return m; }, {});

async function knownUser(uid) { return !!(await loadJSON(uid, 'auth')); }

export default async function handler(req, res) {
  if (req.method !== 'POST') { res.statusCode = 200; return res.end('ok'); }
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body || {};
  const counts = {};
  try {
    for (const it of body.deregistrations || []) { if (it.userId) { await deleteUser(it.userId); counts.deregistrations = (counts.deregistrations || 0) + 1; } }

    const acts = byUser(await resolve(body.activities));
    for (const [uid, list] of Object.entries(acts)) {
      if (!(await knownUser(uid))) continue;
      const cur = await loadJSON(uid, 'activities', {});
      for (const a of list) { const id = String(a.summaryId || a.activityId); cur[id] = pick(a, KEEP_ACT); }
      await saveJSON(uid, 'activities', cur); counts.activities = (counts.activities || 0) + list.length;
    }
    const mets = byUser(await resolve(body.userMetrics));
    for (const [uid, list] of Object.entries(mets)) {
      if (!(await knownUser(uid))) continue;
      const cur = await loadJSON(uid, 'metrics', {});
      for (const m of list) if (m.calendarDate) cur[m.calendarDate] = { vo2Max: m.vo2Max ?? null, fitnessAge: m.fitnessAge ?? null };
      await saveJSON(uid, 'metrics', cur); counts.userMetrics = (counts.userMetrics || 0) + list.length;
    }
    const days = byUser(await resolve(body.dailies));
    for (const [uid, list] of Object.entries(days)) {
      if (!(await knownUser(uid))) continue;
      const cur = await loadJSON(uid, 'dailies', {});
      for (const d of list) if (d.calendarDate) cur[d.calendarDate] = { restingHeartRateInBeatsPerMinute: d.restingHeartRateInBeatsPerMinute ?? null, steps: d.steps ?? null };
      await saveJSON(uid, 'dailies', cur); counts.dailies = (counts.dailies || 0) + list.length;
    }
    for (const it of body.userPermissionsChange || []) {
      if (!it.userId || !(await knownUser(it.userId))) continue;
      const auth = await loadJSON(it.userId, 'auth');
      await saveJSON(it.userId, 'auth', { ...auth, permissions: it.permissions || [] });
      counts.permissions = (counts.permissions || 0) + 1;
    }
    console.log('webhook', JSON.stringify(counts), Object.keys(body).join(','));
  } catch (e) {
    console.error('webhook failed', e && e.message);
  }
  res.statusCode = 200; res.end('ok');
}
