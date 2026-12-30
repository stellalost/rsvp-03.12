import { db, guard, expireCheckouts } from '../../api/_lib.js';

export default async function handler(req, res) {
  if (!guard(req, res, 'POST', true)) return;
  const { data } = await db.from('invites').select('stripe_checkout_session_id,paid_at').limit(5000);
  await expireCheckouts((data || []).filter((r) => !r.paid_at).map((r) => r.stripe_checkout_session_id));
  const { error } = await db.from('invites').delete().gte('id', 0);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
}
