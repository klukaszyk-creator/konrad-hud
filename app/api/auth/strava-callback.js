import { readCookies, verify, saveJSON, loadJSON, sign, cookie, clearCookie, redirect } from '../_lib/core.js';
import { stravaExchange, stravaSync } from '../_lib/strava.js';

export default async function handler(req, res) {
  const url = new URL(req.url, 'https://x');
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const scope = url.searchParams.get('scope') || '';
  const tmp = verify(readCookies(req).hud_sst);
  if (url.searchParams.get('error') || !code || !tmp || tmp.s !== state) return redirect(res, '/?login=error', [clearCookie('hud_sst')]);
  if (!/activity:read/.test(scope)) return redirect(res, '/?login=scope', [clearCookie('hud_sst')]);
  try {
    const t = await stravaExchange(code);
    const uid = `strava:${t.athlete && t.athlete.id}`;
    if (!t.athlete || !t.athlete.id) throw new Error('no athlete');
    const prev = await loadJSON(uid, 'auth');
    await saveJSON(uid, 'auth', { provider: 'strava', access_token: t.access_token, refresh_token: t.refresh_token, expires_at: t.expires_at,
      name: t.athlete.firstname || null, created_at: prev ? prev.created_at : Date.now(), login_at: Date.now(), last_sync: prev ? prev.last_sync : 0 });
    const since = prev && prev.last_sync ? Math.floor(prev.last_sync / 1000) - 86400 : Math.floor(Date.now() / 1000) - 400 * 86400;
    try { const n = await stravaSync(uid, since); console.log('strava login sync', n); }
    catch (e) { console.error('strava first sync failed', e && e.message); }
    redirect(res, '/?login=ok', [clearCookie('hud_sst'), cookie('hud_s', sign({ uid, exp: Date.now() + 30 * 864e5 }), 30 * 86400)]);
  } catch (e) {
    console.error('strava callback failed', e && e.message);
    redirect(res, '/?login=error', [clearCookie('hud_sst')]);
  }
}
