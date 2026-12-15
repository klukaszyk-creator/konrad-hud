import { verify, sign, cookie, redirect } from '../_lib/core.js';

// Second half of the owner login: turns a short-lived signed token into a session on the private domain.
export default function handler(req, res) {
  const t = verify(new URL(req.url, 'https://x').searchParams.get('t'));
  const owner = (process.env.OWNER_GARMIN_ID || '').trim();
  if (!t || t.p !== 'handoff' || !owner || t.uid !== owner) return redirect(res, '/?login=error');
  redirect(res, '/', [cookie('hud_o', sign({ uid: t.uid, owner: true, exp: Date.now() + 30 * 864e5 }), 30 * 86400)]);
}
