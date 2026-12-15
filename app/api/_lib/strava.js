// Strava OAuth + activity sync. Activities are stored in the same shape as Garmin summaries.
import { loadJSON, saveJSON, APP_URL } from './core.js';

export const STRAVA = {
  authorize: 'https://www.strava.com/oauth/authorize',
  token: 'https://www.strava.com/oauth/token',
  deauth: 'https://www.strava.com/oauth/deauthorize',
  api: 'https://www.strava.com/api/v3',
};
export const STRAVA_REDIRECT = `${APP_URL}/api/auth/strava-callback`;

async function tokenRequest(params) {
  const body = new URLSearchParams({ client_id: process.env.STRAVA_CLIENT_ID, client_secret: process.env.STRAVA_CLIENT_SECRET, ...params });
  const res = await fetch(STRAVA.token, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
  const text = await res.text();
  if (!res.ok) { const e = new Error(`Strava token ${res.status}: ${text.slice(0, 200)}`); e.status = res.status; e.kind = 'token'; throw e; }
  const t = JSON.parse(text);
  return { access_token: t.access_token, refresh_token: t.refresh_token, expires_at: (t.expires_at || 0) * 1000 - 300000, athlete: t.athlete };
}
export const stravaExchange = (code) => tokenRequest({ code, grant_type: 'authorization_code' });

export async function stravaToken(uid) {
  const auth = await loadJSON(uid, 'auth');
  if (!auth) return null;
  if (Date.now() < auth.expires_at) return auth.access_token;
  const fresh = await tokenRequest({ grant_type: 'refresh_token', refresh_token: auth.refresh_token });
  await saveJSON(uid, 'auth', { ...auth, access_token: fresh.access_token, refresh_token: fresh.refresh_token, expires_at: fresh.expires_at });
  return fresh.access_token;
}

// Map a Strava activity to the Garmin-like summary used by compute().
function toSummary(a) {
  const local = a.start_date_local || a.start_date;
  return {
    summaryId: `s${a.id}`, activityId: a.id, activityName: a.name, activityType: a.sport_type || a.type,
    startTimeInSeconds: Math.floor(Date.parse(local) / 1000), startTimeOffsetInSeconds: 0,
    durationInSeconds: a.moving_time || a.elapsed_time, distanceInMeters: a.distance,
    averageHeartRateInBeatsPerMinute: a.average_heartrate ? Math.round(a.average_heartrate) : undefined,
    maxHeartRateInBeatsPerMinute: a.max_heartrate ? Math.round(a.max_heartrate) : undefined,
    totalElevationGainInMeters: a.total_elevation_gain,
  };
}

// Pull activities since `afterSec` (all pages, max 10 pages of 200) into the user's store.
// Pull activities newer than `afterSec` into the user's store.
// Pages newest-first without the `after` filter (Strava sometimes answers 404 to it) and stops at the cutoff.
async function getPage(token, page, perPage) {
  const res = await fetch(`${STRAVA.api}/athlete/activities?per_page=${perPage}&page=${page}`, { headers: { authorization: `Bearer ${token}` } });
  if (res.ok) return res.json();
  const e = new Error(`Strava activities ${res.status} (page ${page}, per_page ${perPage}): ${(await res.text()).slice(0, 200)}`);
  e.status = res.status; throw e;
}
export async function stravaSync(uid, afterSec) {
  const token = await stravaToken(uid);
  if (!token) return 0;
  const cutoff = Math.max(0, afterSec | 0);
  const cur = await loadJSON(uid, 'activities', {});
  let added = 0, perPage = 100;
  for (let page = 1; page <= 30; page++) {
    let list;
    try { list = await getPage(token, page, perPage); }
    catch (e) {
      if (e.status === 404 && perPage > 30) { console.error(String(e.message)); perPage = 30; page = 0; continue; }
      if (e.status === 404 && added > 0) { console.error(String(e.message)); break; }
      throw e;
    }
    if (!Array.isArray(list) || !list.length) break;
    let older = false;
    for (const a of list) {
      const t = Math.floor(Date.parse(a.start_date || a.start_date_local) / 1000);
      if (t < cutoff) { older = true; continue; }
      cur[`s${a.id}`] = toSummary(a); added++;
    }
    if (older || list.length < perPage) break;
  }
  await saveJSON(uid, 'activities', cur);
  const auth = await loadJSON(uid, 'auth');
  await saveJSON(uid, 'auth', { ...auth, last_sync: Date.now() });
  return added;
}

export async function stravaDeauthorize(uid) {
  try {
    const token = await stravaToken(uid);
    if (token) await fetch(STRAVA.deauth, { method: 'POST', headers: { authorization: `Bearer ${token}` } });
  } catch { /* already revoked */ }
}
