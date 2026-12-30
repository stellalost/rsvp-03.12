import list from '../../lib/admin/list.js';
import seed from '../../lib/admin/seed.js';
import clear from '../../lib/admin/clear.js';
import revoke from '../../lib/admin/revoke.js';
import quota from '../../lib/admin/quota.js';
import payment from '../../lib/admin/payment.js';

const actions = { list, seed, clear, revoke, quota, payment };

export default function handler(req, res) {
  const action = req.query?.action;
  const run = actions[action];
  if (!run) return res.status(404).json({ error: 'not found.' });
  return run(req, res);
}
