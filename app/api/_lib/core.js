// Shared helpers: sessions, PKCE, storage, Garmin API calls.
import crypto from 'node:crypto';
import * as blob from '@vercel/blob';

export const GARMIN = {
  authorize: 'https://connect.garmin.com/oauth2Confirm',
  token: 'https://connectapi.garmin.com/di-oauth2-service/oauth/token',
  api: 'https://apis.garmin.com/wellness-api/rest',
};
export const APP_URL = (process.env.APP_URL || 'https://hud-biegowy.vercel.app').replace(/\/$/, '');
export const PRIVATE_URL = (process.env.PRIVATE_URL || 'https://konrad-hud.vercel.app').replace(/\/$/, '');
// Owner session for the private HUD (separate cookie on the private domain).
export function ownerUser(req) {
  const s = verify(readCookies(req).hud_o);
  const owner = (process.env.OWNER_GARMIN_ID || '').trim();
  return s && s.owner && owner && String(s.uid) === owner ? s.uid : null;
}
export const REDIRECT_URI = `${APP_URL}/api/auth/callback`;

// ---------- base64url / signing ----------
const b64u = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
function secret() {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error('SESSION_SECRET is not set');
  return s;
}
export function sign(obj) {
  const body = b64u(JSON.stringify(obj));
  const mac = b64u(crypto.createHmac('sha256', secret()).update(body).digest());
  return `${body}.${mac}`;
}
export function verify(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [body, mac] = token.split('.');
  const want = b64u(crypto.createHmac('sha256', secret()).update(body).digest());
  const a = Buffer.from(mac), b = Buffer.from(want);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const obj = JSON.parse(unb64u(body).toString('utf8'));
    if (obj.exp && Date.now() > obj.exp) return null;
    return obj;
  } catch { return null; }
}

// ---------- cookies ----------
export function readCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
export function cookie(name, value, maxAgeSec) {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSec}`;
}
export const clearCookie = (name) => `${name}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

export function sessionUser(req) {
  const s = verify(readCookies(req).hud_s);
  return s && s.uid ? s.uid : null;
}

// ---------- PKCE ----------
export function pkce() {
  const verifier = b64u(crypto.randomBytes(48));
  const challenge = b64u(crypto.createHash('sha256').update(verifier).digest());
  const state = b64u(crypto.randomBytes(16));
  return { verifier, challenge, state };
}

// ---------- storage (private Vercel Blob) ----------
const keyFor = (uid) => crypto.createHash('sha256').update(`hud:${uid}`).digest('hex').slice(0, 32);

// Each save writes a new, never-overwritten file; reads take the newest one.
// This avoids stale CDN reads of overwritten blobs.
const dir = (uid, name) => `users/${keyFor(uid)}/${name}/`;
async function listDir(prefix) {
  const out = []; let cursor;
  do { const r = await blob.list({ prefix, cursor, limit: 1000 }); out.push(...r.blobs); cursor = r.hasMore ? r.cursor : undefined; } while (cursor);
  return out.sort((a, b) => (a.pathname < b.pathname ? -1 : 1));
}
async function readBlob(b) {
  if (typeof blob.get === 'function') {
    const r = await blob.get(b.pathname, { access: 'private' });
    if (!r) return null;
    if (r.stream) return JSON.parse(await new Response(r.stream).text());
    if (typeof r.text === 'function') return JSON.parse(await r.text());
  }
  const res = await fetch(b.downloadUrl || b.url, { headers: { authorization: `Bearer ${process.env.BLOB_READ_WRITE_TOKEN}` }, cache: 'no-store' });
  if (!res.ok) return null;
  return await res.json();
}
export async function saveJSON(uid, name, data) {
  const stamp = `${String(Date.now()).padStart(15, '0')}-${crypto.randomBytes(4).toString('hex')}`;
  const pathname = `${dir(uid, name)}${stamp}.json`;
  await blob.put(pathname, JSON.stringify(data), { access: 'private', addRandomSuffix: false, contentType: 'application/json' });
  try {
    const all = await listDir(dir(uid, name));
    const old = all.filter((b) => b.pathname < pathname).slice(0, -1);
    if (old.length) await blob.del(old.map((b) => b.url));
  } catch (e) { console.error('cleanup failed', e && e.message); }
}
export async function loadJSON(uid, name, fallback = null) {
  const all = await listDir(dir(uid, name));
  if (!all.length) return fallback;
  const data = await readBlob(all[all.length - 1]);
  return data == null ? fallback : data;
}
export async function deleteUser(uid) {
  const prefix = `users/${keyFor(uid)}/`;
  const blobs = await listDir(prefix);
  if (blobs.length) await blob.del(blobs.map((b) => b.url));
}

// ---------- Garmin tokens ----------
async function tokenRequest(params) {
  const body = new URLSearchParams({ client_id: process.env.GARMIN_CLIENT_ID, client_secret: process.env.GARMIN_CLIENT_SECRET, ...params });
  const res = await fetch(GARMIN.token, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
  const text = await res.text();
  if (!res.ok) throw new Error(`Garmin token ${res.status}: ${text.slice(0, 200)}`);
  const t = JSON.parse(text);
  const now = Date.now();
  return {
    access_token: t.access_token,
    refresh_token: t.refresh_token,
    expires_at: now + Math.max(0, (t.expires_in || 86400) - 600) * 1000,
    refresh_expires_at: now + (t.refresh_token_expires_in || 7776000) * 1000,
  };
}
export const exchangeCode = (code, verifier) =>
  tokenRequest({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: REDIRECT_URI });

export async function accessToken(uid) {
  const auth = await loadJSON(uid, 'auth');
  if (!auth) return null;
  if (Date.now() < auth.expires_at) return auth.access_token;
  const fresh = await tokenRequest({ grant_type: 'refresh_token', refresh_token: auth.refresh_token });
  await saveJSON(uid, 'auth', { ...auth, ...fresh, refreshed_at: Date.now() });
  return fresh.access_token;
}

export async function garminGet(url, token) {
  const res = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
  const text = await res.text();
  return { status: res.status, ok: res.ok, data: text ? safeJSON(text) : null };
}
const safeJSON = (t) => { try { return JSON.parse(t); } catch { return t; } };

// Ask Garmin to push history (backfill) in 90-day windows.
export async function requestBackfill(token, days = 365) {
  const types = ['activities', 'userMetrics', 'dailies'];
  const now = Math.floor(Date.now() / 1000);
  const results = [];
  for (const type of types) {
    for (let end = now; end > now - days * 86400; end -= 90 * 86400) {
      const start = Math.max(now - days * 86400, end - 90 * 86400);
      const url = `${GARMIN.api}/backfill/${type}?summaryStartTimeInSeconds=${start}&summaryEndTimeInSeconds=${end}`;
      try { const r = await garminGet(url, token); results.push(`${type}:${r.status}`); }
      catch (e) { results.push(`${type}:err`); }
    }
  }
  return results;
}

export function sendJSON(res, status, obj) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(obj));
}
export function redirect(res, location, cookies = []) {
  res.statusCode = 302;
  if (cookies.length) res.setHeader('set-cookie', cookies);
  res.setHeader('location', location);
  res.end();
}
