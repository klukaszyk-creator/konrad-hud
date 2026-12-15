import { clearCookie, redirect } from '../_lib/core.js';

export default function handler(req, res) {
  redirect(res, '/', [clearCookie('hud_o')]);
}
