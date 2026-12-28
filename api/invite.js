import { db, hash, bearer, guard, LIST_CLOSED } from './_lib.js';

export default async function handler(req, res) {
  if (!guard(req, res, 'GET')) return;
  const token = bearer(req);
  if (!token) return res.status(401).json({ error: 'this link is not valid or has been cancelled.' });
  const h = hash(token);
  const { data: me } = await db.from('invites').select('id,name,email,phone,status,level,quota,child_quota,access,child_access,release_at,payment_required,descendants_payment_required,paid_at').eq('token_hash', h).neq('status', 'revoked').maybeSingle();
  if (!me) return res.status(404).json({ error: 'this link is not valid or has been cancelled.' });
  const due = me.release_at && new Date(me.release_at).getTime() <= Date.now();
  const released = me.status === 'confirmed' ? due || !me.release_at : me.status === 'applied' && !!due;
  if (!released) {
    return res.json({ me: { name: me.name, email: me.email, phone: me.phone, status: me.status, payment_required: me.payment_required, paid: !!me.paid_at }, children: [], remaining: 0, released: false, closed: LIST_CLOSED });
  }
  if (me.status === 'applied') {
    const { data: saved } = await db.from('invites').update({ status: 'confirmed' }).eq('id', me.id).eq('status', 'applied').select('id');
    if (saved?.length) me.status = 'confirmed';
  }
  const { data: children } = await db.from('invites').select('id,name,email,status,access,payment_required,paid_at').eq('parent_id', me.id).neq('status', 'revoked').order('id');
  const canAdd = me.level < 3 && me.status === 'confirmed';
  const remaining = canAdd ? Math.max(0, me.quota - (children?.length || 0)) : 0;
  delete me.id;
  delete me.release_at;
  me.paid = !!me.paid_at;
  delete me.paid_at;
  res.json({ me, children: (children || []).map(({ paid_at, ...child }) => ({ ...child, paid: !!paid_at })), remaining, released: true, closed: LIST_CLOSED });
}
