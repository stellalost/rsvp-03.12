import {
  db, hash, bearer, guard, sendMany, isBusy, LIST_CLOSED, LIST_FULL,
  stripe, sealToken, PAYMENT_AMOUNT, PAYMENT_CURRENCY
} from './_lib.js';

async function checkout(invite) {
  if (!stripe) throw new Error('payments are not configured.');
  if (invite.stripe_checkout_session_id) {
    const session = await stripe.checkout.sessions.retrieve(invite.stripe_checkout_session_id);
    if (session.status === 'open') return { checkoutUrl: session.url };
    if (session.payment_status === 'paid') return { pending: true };
    await db.from('invites').update({ stripe_checkout_session_id: null }).eq('id', invite.id).eq('stripe_checkout_session_id', session.id);
  }
  const site = process.env.SITE_URL;
  const session = await stripe.checkout.sessions.create({
    mode: 'payment', customer_email: invite.email, client_reference_id: String(invite.id),
    metadata: { invite_id: String(invite.id) },
    line_items: [{ quantity: 1, price_data: { currency: PAYMENT_CURRENCY, unit_amount: PAYMENT_AMOUNT, product_data: { name: 'lost nye party invitation' } } }],
    payment_intent_data: { receipt_email: invite.email },
    success_url: `${site}/#payment=success`, cancel_url: `${site}/#payment=cancelled`
  });
  const { data: saved } = await db.from('invites').update({ stripe_checkout_session_id: session.id }).eq('id', invite.id).eq('status', 'applied').is('paid_at', null).select('id').maybeSingle();
  if (!saved) { await stripe.checkout.sessions.expire(session.id).catch(() => {}); throw new Error('could not start payment. try again.'); }
  const { data: winner } = await db.from('invites').select('stripe_checkout_session_id').eq('id', invite.id).single();
  if (winner?.stripe_checkout_session_id !== session.id) { await stripe.checkout.sessions.expire(session.id).catch(() => {}); return checkout({ ...invite, stripe_checkout_session_id: winner?.stripe_checkout_session_id }); }
  return { checkoutUrl: session.url };
}

export default async function handler(req, res) {
  if (!guard(req, res, 'POST')) return;
  const token = bearer(req);
  const name = String(req.body?.name || '').trim().slice(0, 100);
  const last_name = String(req.body?.last_name || '').trim().slice(0, 100);
  if (!token || !name || !last_name) return res.status(400).json({ error: 'enter your first and last name.' });
  const { data: existing } = await db.from('invites').select('id,email,status,access,quota,level,payment_required,paid_at,stripe_checkout_session_id').eq('token_hash', hash(token)).neq('status', 'revoked').maybeSingle();
  if (!existing) return res.status(404).json({ error: 'this link is not valid or has been cancelled.' });
  if (existing.status === 'confirmed') return res.json({ ok: true });
  if (existing.status === 'invited' && LIST_CLOSED) return res.status(403).json({ error: LIST_FULL });

  if (existing.payment_required && !existing.paid_at) {
    const { data, error } = await db.from('invites').update({ name, last_name, status: 'applied', applied_at: existing.status === 'invited' ? new Date().toISOString() : undefined, token_ciphertext: sealToken(token) }).eq('id', existing.id).in('status', ['invited', 'applied']).select('id,email,stripe_checkout_session_id').maybeSingle();
    if (error || !data) return res.status(409).json({ error: 'we have already received your request.' });
    try { return res.json(await checkout({ ...existing, ...data })); }
    catch (error) { console.error('stripe checkout error', error); return res.status(502).json({ error: error.message || 'could not start payment. try again.' }); }
  }

  const { data, error } = await db.from('invites').update({ name, last_name, status: 'confirmed', applied_at: new Date().toISOString() }).eq('id', existing.id).in('status', ['invited', 'applied']).select('id,email').maybeSingle();
  if (error || !data) return res.status(409).json({ error: 'we have already received your request.' });
  const mailError = await sendMany([{ to: data.email, name: `${name} ${last_name}`, token }], 'confirmation');
  if (mailError) console.error('confirmation email failed after confirmation', data.id, mailError);
  res.json({ ok: true });
}
