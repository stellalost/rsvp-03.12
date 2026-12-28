import { db, hash, newToken, bearer, emailOk, guard, sendMany, cancelScheduled, expireCheckouts, LIST_CLOSED, LIST_FULL } from './_lib.js';

export default async function handler(req, res) {
  if (!guard(req, res, 'POST')) return;
  if (LIST_CLOSED) return res.status(403).json({ error: LIST_FULL });
  const token = bearer(req);
  const id = Number(req.body?.id);
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!token || !Number.isInteger(id)) return res.status(400).json({ error: 'missing guest.' });
  if (!emailOk(email)) return res.status(400).json({ error: 'enter a valid email.' });

  const { data: parent } = await db.from('invites').select('id,status,level').eq('token_hash', hash(token)).neq('status', 'revoked').maybeSingle();
  if (!parent) return res.status(404).json({ error: 'this link is not valid or has been cancelled.' });
  if (parent.status !== 'confirmed' || parent.level >= 3) return res.status(400).json({ error: 'you can\'t edit guests.' });

  const { data: child } = await db.from('invites').select('id,name,email,status,token_hash,applied_at,release_at,release_email_id,payment_required,paid_at,stripe_checkout_session_id,token_ciphertext').eq('id', id).eq('parent_id', parent.id).neq('status', 'revoked').maybeSingle();
  if (!child) return res.status(404).json({ error: 'this guest is not on your list.' });
  if (child.email === email) return res.json({ ok: true });

  const raw = newToken();
  const { error } = await db.from('invites').update({
    email,
    token_hash: hash(raw),
    status: 'invited',
    applied_at: null,
    release_at: null,
    release_email_id: null,
    stripe_checkout_session_id: child.paid_at ? child.stripe_checkout_session_id : null,
    token_ciphertext: null
  }).eq('id', child.id).eq('parent_id', parent.id);
  if (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'already on the list' });
    return res.status(400).json({ error: error.message });
  }

  const mailError = await sendMany([{ to: email, name: child.name, token: raw, paymentRequired: child.payment_required }], 'apply');
  if (mailError) {
    await db.from('invites').update({
      email: child.email,
      token_hash: child.token_hash,
      status: child.status,
      applied_at: child.applied_at,
      release_at: child.release_at,
      release_email_id: child.release_email_id,
      stripe_checkout_session_id: child.stripe_checkout_session_id,
      token_ciphertext: child.token_ciphertext
    }).eq('id', child.id);
    return res.status(502).json({ error: 'the email did not send. their address was not changed.' });
  }

  await Promise.all([
    child.release_email_id && child.release_at && new Date(child.release_at).getTime() > Date.now() ? cancelScheduled([child.release_email_id]) : null,
    !child.paid_at && child.stripe_checkout_session_id ? expireCheckouts([child.stripe_checkout_session_id]) : null
  ]);
  res.json({ ok: true });
}
