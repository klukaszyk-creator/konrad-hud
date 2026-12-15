import { saveJSON, loadJSON, sendJSON, GARMIN } from './_lib/core.js';

// ?check=keys tests the stored client credentials with a dummy refresh token.
// A wrong client id/secret and a merely invalid token give different answers; no secret is returned.
async function probe(url, params) {
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params) });
    const text = (await res.text()).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 160);
    return { status: res.status, body: text };
  } catch (e) { return { error: String(e && e.message).slice(0, 120) }; }
}
const shape = (v) => (v ? { length: v.length, trimmed: v === v.trim(), quoted: /^["']|["']$/.test(v) } : null);

export default async function handler(req, res) {
  const env = process.env;
  const out = { garmin_client: !!env.GARMIN_CLIENT_ID, garmin_secret: !!env.GARMIN_CLIENT_SECRET, strava_client: !!env.STRAVA_CLIENT_ID, strava_secret: !!env.STRAVA_CLIENT_SECRET, session_secret: !!env.SESSION_SECRET, blob: !!env.BLOB_READ_WRITE_TOKEN };
  try { const t = Date.now(); await saveJSON('__selftest__', 'ping', { t }); const r = await loadJSON('__selftest__', 'ping'); out.storage = r && r.t === t ? 'ok' : 'mismatch'; }
  catch (e) { out.storage = `error: ${String(e && e.message).slice(0, 120)}`; }
  if (new URL(req.url, 'https://x').searchParams.get('check') === 'keys') {
    out.keys = {
      strava_id_shape: shape(env.STRAVA_CLIENT_ID), strava_secret_shape: shape(env.STRAVA_CLIENT_SECRET),
      garmin_id_shape: shape(env.GARMIN_CLIENT_ID), garmin_secret_shape: shape(env.GARMIN_CLIENT_SECRET),
      strava: env.STRAVA_CLIENT_ID ? await probe('https://www.strava.com/oauth/token', { client_id: env.STRAVA_CLIENT_ID, client_secret: env.STRAVA_CLIENT_SECRET || '', grant_type: 'refresh_token', refresh_token: 'diagnostic-invalid-token' }) : null,
      garmin: env.GARMIN_CLIENT_ID ? await probe(GARMIN.token, { client_id: env.GARMIN_CLIENT_ID, client_secret: env.GARMIN_CLIENT_SECRET || '', grant_type: 'refresh_token', refresh_token: 'diagnostic-invalid-token' }) : null,
    };
  }
  sendJSON(res, 200, out);
}
