import { sessionUser, loadJSON, sendJSON, deleteUser } from './_lib/core.js';
import { compute } from './_lib/compute.js';
import { stravaSync } from './_lib/strava.js';

export default async function handler(req, res) {
  const uid = sessionUser(req);
  if (!uid) return sendJSON(res, 401, { error: 'not_logged_in' });
  try {
    const auth = await loadJSON(uid, 'auth');
    if (!auth) return sendJSON(res, 401, { error: 'not_logged_in' });
    const strava = uid.startsWith('strava:');
    if (strava && Date.now() - (auth.last_sync || 0) > 30 * 60 * 1000) {
      const since = auth.last_sync ? Math.floor(auth.last_sync / 1000) - 86400 : Math.floor(Date.now() / 1000) - 400 * 86400;
      try { await stravaSync(uid, since); }
      catch (e) {
        console.error('strava sync failed', e && e.message);
        // Only a rejected refresh token means the user revoked access.
        if (e && e.kind === 'token' && (e.status === 400 || e.status === 401)) { await deleteUser(uid); return sendJSON(res, 401, { error: 'revoked' }); }
      }
    }
    const [activities, metrics, dailies] = await Promise.all([
      loadJSON(uid, 'activities', {}), loadJSON(uid, 'metrics', {}), loadJSON(uid, 'dailies', {}),
    ]);
    const data = compute({ activities, metrics, dailies }, new Date(), strava ? 'strava' : 'garmin');
    if (!data) return sendJSON(res, 200, { status: strava ? 'empty' : 'waiting', provider: strava ? 'strava' : 'garmin', since: auth.backfill_at || auth.login_at });
    sendJSON(res, 200, { status: 'ok', data });
  } catch (e) {
    console.error('me failed', e && e.message);
    sendJSON(res, 500, { error: 'server_error' });
  }
}
