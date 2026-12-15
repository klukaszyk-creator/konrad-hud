import { GARMIN, PRIVATE_URL, readCookies, verify, exchangeCode, garminGet, saveJSON, loadJSON, sign, cookie, clearCookie, redirect, requestBackfill } from '../_lib/core.js';

export default async function handler(req, res) {
  const url = new URL(req.url, 'https://x');
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const tmp = verify(readCookies(req).hud_pkce);
  const fail = (tmp && tmp.o) ? `${PRIVATE_URL}/?login=error` : '/?login=error';
  if (!code || !tmp || tmp.s !== state) return redirect(res, fail, [clearCookie('hud_pkce')]);
  try {
    const tokens = await exchangeCode(code, tmp.v);
    const who = await garminGet(`${GARMIN.api}/user/id`, tokens.access_token);
    const uid = who.data && who.data.userId;
    if (!uid) throw new Error(`user/id ${who.status}`);
    const prev = await loadJSON(uid, 'auth');
    await saveJSON(uid, 'auth', { ...tokens, userId: uid, created_at: prev ? prev.created_at : Date.now(), login_at: Date.now() });
    if (!prev || !prev.backfill_at) {
      const bf = await requestBackfill(tokens.access_token);
      const cur = await loadJSON(uid, 'auth');
      await saveJSON(uid, 'auth', { ...cur, backfill_at: Date.now(), backfill: bf });
    }
    if (tmp.o) {
      // Login for the private HUD: only the owner's Garmin account gets in.
      const owner = (process.env.OWNER_GARMIN_ID || '').trim();
      console.log('owner login attempt', JSON.stringify({ uid: String(uid), match: !!owner && String(uid) === owner }));
      if (!owner || String(uid) !== owner) return redirect(res, `${PRIVATE_URL}/?denied=1`, [clearCookie('hud_pkce')]);
      const t = sign({ p: 'handoff', uid: String(uid), exp: Date.now() + 120000 });
      return redirect(res, `${PRIVATE_URL}/api/auth/handoff?t=${encodeURIComponent(t)}`, [clearCookie('hud_pkce')]);
    }
    const session = sign({ uid, exp: Date.now() + 30 * 864e5 });
    redirect(res, '/?login=ok', [clearCookie('hud_pkce'), cookie('hud_s', session, 30 * 86400)]);
  } catch (e) {
    console.error('callback failed', e && e.message);
    redirect(res, fail, [clearCookie('hud_pkce')]);
  }
}
