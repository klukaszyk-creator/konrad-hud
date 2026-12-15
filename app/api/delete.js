import { GARMIN, sessionUser, accessToken, deleteUser, clearCookie, sendJSON } from './_lib/core.js';
import { stravaDeauthorize } from './_lib/strava.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return sendJSON(res, 405, { error: 'method' });
  const uid = sessionUser(req);
  if (!uid) return sendJSON(res, 401, { error: 'not_logged_in' });
  try {
    if (uid.startsWith('strava:')) await stravaDeauthorize(uid);
    else {
      const token = await accessToken(uid).catch(() => null);
      if (token) await fetch(`${GARMIN.api}/user/registration`, { method: 'DELETE', headers: { authorization: `Bearer ${token}` } }).catch(() => {});
    }
    await deleteUser(uid);
    res.setHeader('set-cookie', [clearCookie('hud_s')]);
    sendJSON(res, 200, { ok: true });
  } catch (e) {
    console.error('delete failed', e && e.message);
    sendJSON(res, 500, { error: 'server_error' });
  }
}
