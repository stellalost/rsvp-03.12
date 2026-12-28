import { db, hash, bearer, guard, cancelScheduled, expireCheckouts } from './_lib.js';

function branchIds(rows, root) {
  const ids = new Set([root]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const r of rows) {
      if (r.parent_id && ids.has(r.parent_id) && !ids.has(r.id)) {
        ids.add(r.id);
        grew = true;
      }
    }
  }
  return ids;
}

export default async function handler(req, res) {
  if (!guard(req, res, 'POST')) return;
  const token = bearer(req);
  const id = Number(req.body?.id);
  if (!token || !Number.isInteger(id)) return res.status(400).json({ error: 'missing guest.' });

  const { data: parent } = await db.from('invites').select('id,status,level').eq('token_hash', hash(token)).neq('status', 'revoked').maybeSingle();
  if (!parent) return res.status(404).json({ error: 'this link is not valid or has been cancelled.' });
  if (parent.status !== 'confirmed' || parent.level >= 3) return res.status(400).json({ error: 'you can\'t edit guests.' });

  const { data: child } = await db.from('invites').select('id').eq('id', id).eq('parent_id', parent.id).neq('status', 'revoked').maybeSingle();
  if (!child) return res.status(404).json({ error: 'this guest is not on your list.' });

  const { data: rows, error: readError } = await db.from('invites').select('id,parent_id,release_email_id,release_at,status,stripe_checkout_session_id,paid_at').limit(5000);
  if (readError) return res.status(500).json({ error: readError.message });
  const ids = branchIds(rows || [], child.id);
  const now = Date.now();
  const pending = (rows || [])
    .filter((r) => ids.has(r.id) && r.status !== 'revoked' && r.release_email_id && r.release_at && new Date(r.release_at).getTime() > now)
    .map((r) => r.release_email_id);
  const { error } = await db.rpc('revoke_branch', { p_id: child.id });
  if (error) return res.status(400).json({ error: error.message });
  await Promise.all([
    cancelScheduled(pending),
    expireCheckouts((rows || []).filter((r) => ids.has(r.id) && !r.paid_at).map((r) => r.stripe_checkout_session_id))
  ]);
  res.json({ ok: true });
}
