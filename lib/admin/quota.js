import { db, guard } from '../../api/_lib.js';

export default async function handler(req, res) {
  if (!guard(req, res, 'POST', true)) return;
  const id = parseInt(req.body?.id, 10);
  const quota = parseInt(req.body?.quota, 10);
  const sentChild = req.body?.child_quota;
  const child = sentChild == null || sentChild === '' ? null : parseInt(sentChild, 10);
  if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(quota)) return res.status(400).json({ error: 'missing guest.' });
  const { error } = await db.rpc('set_quota', { p_id: id, p_quota: quota, p_child_quota: Number.isInteger(child) ? child : null });
  if (error) return res.status(400).json({ error: error.message });
  res.json({ ok: true });
}
