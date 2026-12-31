import { db, hash, bearer, guard, LIST_CLOSED, invitesClosed } from './_lib.js';

export default async function handler(req, res) {
  if (!guard(req, res, 'GET')) return;
  const token = bearer(req);
  if (!token) return res.status(401).json({ error: 'this link is not valid or has been cancelled.' });
  const { data: me } = await db.from('invites').select('id,name,last_name,email,status,level,quota,child_quota,access,child_access,payment_required,descendants_payment_required,paid_at').eq('token_hash', hash(token)).neq('status', 'revoked').maybeSingle();
  if (!me) return res.status(404).json({ error: 'this link is not valid or has been cancelled.' });
  const released = me.status === 'confirmed';
  if (!released) return res.json({ me: { name: me.name, last_name: me.last_name || '', email: me.email, status: me.status, payment_required: me.payment_required, paid: !!me.paid_at }, children: [], remaining: 0, released: false, closed: LIST_CLOSED, invites_closed: invitesClosed() });
  const { data: children } = await db.from('invites').select('id,name,email,status,access,payment_required,paid_at').eq('parent_id', me.id).neq('status', 'revoked').order('id');
  const canAdd = me.level < 3;
  const remaining = canAdd ? Math.max(0, me.quota - (children?.length || 0)) : 0;
  delete me.id;
  me.paid = !!me.paid_at;
  delete me.paid_at;
  res.json({ me, children: (children || []).map(({ paid_at, ...child }) => ({ ...child, paid: !!paid_at })), remaining, released: true, closed: LIST_CLOSED, invites_closed: invitesClosed() });
}
