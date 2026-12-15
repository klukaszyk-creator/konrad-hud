import { pkce, sign, cookie, redirect, sendJSON } from '../_lib/core.js';
import { STRAVA, STRAVA_REDIRECT } from '../_lib/strava.js';

export default function handler(req, res) {
  if (!process.env.STRAVA_CLIENT_ID) return sendJSON(res, 503, { error: 'Logowanie Strava nie jest jeszcze skonfigurowane.' });
  const { state } = pkce();
  const url = new URL(STRAVA.authorize);
  url.search = new URLSearchParams({
    client_id: process.env.STRAVA_CLIENT_ID, redirect_uri: STRAVA_REDIRECT, response_type: 'code',
    approval_prompt: 'auto', scope: 'read,activity:read_all', state,
  }).toString();
  redirect(res, url.toString(), [cookie('hud_sst', sign({ s: state, exp: Date.now() + 600000 }), 600)]);
}
