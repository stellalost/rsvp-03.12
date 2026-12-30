import { db, guard } from '../../api/_lib.js';

export default async function handler(req, res) {
  if (!guard(req, res, 'GET', true)) return;
  const { data, error } = await db.from('invites').select('id,parent_id,name,last_name,email,phone,status,level,quota,child_quota,access,child_access,payment_required,descendants_payment_required,paid_at').order('id').limit(5000);
  if (error) return res.status(500).json({ error: error.message });
  const rows = data.map((r) => ({ ...r, parent: r.parent_id }));
  res.json({ rows, count: rows.filter((r) => r.status !== 'revoked').length });
}
