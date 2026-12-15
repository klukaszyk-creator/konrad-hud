import { GARMIN, REDIRECT_URI, pkce, sign, cookie, redirect, sendJSON } from '../_lib/core.js';

export default function handler(req, res) {
  if (!process.env.GARMIN_CLIENT_ID) return sendJSON(res, 503, { error: 'Logowanie Garmin nie jest jeszcze skonfigurowane.' });
  const { verifier, challenge, state } = pkce();
  const url = new URL(GARMIN.authorize);
  url.search = new URLSearchParams({
    response_type: 'code', client_id: process.env.GARMIN_CLIENT_ID, code_challenge: challenge,
    code_challenge_method: 'S256', redirect_uri: REDIRECT_URI, state,
  }).toString();
  const owner = new URL(req.url, 'https://x').searchParams.get('owner') === '1';
  const tmp = sign({ v: verifier, s: state, o: owner ? 1 : 0, exp: Date.now() + 10 * 60 * 1000 });
  redirect(res, url.toString(), [cookie('hud_pkce', tmp, 600)]);
}
