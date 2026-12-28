import {
  db, hash, bearer, guard, sendConfirmPair, isBusy, RELEASE_MS, LIST_CLOSED, LIST_FULL,
  stripe, sealToken, PAYMENT_AMOUNT, PAYMENT_CURRENCY
} from './_lib.js';

async function checkout(invite) {
  if (!stripe) throw new Error('payments are not configured.');

  if (invite.stripe_checkout_session_id) {
    const session = await stripe.checkout.sessions.retrieve(invite.stripe_checkout_session_id);
    if (session.status === 'open') return { checkoutUrl: session.url };
    if (session.payment_status === 'paid') return { pending: true };
    await db.from('invites').update({ stripe_checkout_session_id: null })
      .eq('id', invite.id).eq('stripe_checkout_session_id', session.id);
  }

  const site = String(process.env.SITE_URL || '').replace(/\/$/, '');
  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    customer_email: invite.email,
    client_reference_id: String(invite.id),
    metadata: { invite_id: String(invite.id) },
    line_items: [{
      quantity: 1,
      price_data: {
        currency: PAYMENT_CURRENCY,
        unit_amount: PAYMENT_AMOUNT,
        product_data: { name: 'lost nye rsvp' }
      }
    }],
    payment_intent_data: { receipt_email: invite.email },
    success_url: `${site}/#payment=success`,
    cancel_url: `${site}/#payment=cancelled`
  });

  const { data: saved } = await db.from('invites')
    .update({ stripe_checkout_session_id: session.id })
    .eq('id', invite.id)
    .is('stripe_checkout_session_id', null)
    .select('id')
    .maybeSingle();
  if (saved) return { checkoutUrl: session.url };

  await stripe.checkout.sessions.expire(session.id).catch(() => {});
  const { data: winner } = await db.from('invites').select('stripe_checkout_session_id').eq('id', invite.id).single();
  if (!winner?.stripe_checkout_session_id) throw new Error('could not start payment. try again.');
  const current = await stripe.checkout.sessions.retrieve(winner.stripe_checkout_session_id);
  return current.status === 'open' ? { checkoutUrl: current.url } : { pending: true };
}

export default async function handler(req, res) {
  if (!guard(req, res, 'POST')) return;
  const token = bearer(req);
  const name = String(req.body?.name || '').trim().slice(0, 100);
  const phone = String(req.body?.phone || '').trim().slice(0, 30);
  if (!token || !name || phone.replace(/\D/g, '').length < 7) {
    return res.status(400).json({ error: 'enter your name and a valid phone number.' });
  }

  const { data: existing } = await db.from('invites')
    .select('id,email,status,access,quota,level,payment_required,paid_at,stripe_checkout_session_id')
    .eq('token_hash', hash(token)).neq('status', 'revoked').maybeSingle();
  if (!existing) return res.status(404).json({ error: 'this link is not valid or has been cancelled.' });
  if (existing.status === 'confirmed') return res.json({ ok: true });
  if (existing.status === 'invited' && LIST_CLOSED) return res.status(403).json({ error: LIST_FULL });

  if (existing.payment_required && !existing.paid_at) {
    const { data, error } = await db.from('invites').update({
      name,
      phone,
      status: 'applied',
      applied_at: existing.status === 'invited' ? new Date().toISOString() : undefined,
      token_ciphertext: sealToken(token)
    }).eq('id', existing.id).in('status', ['invited', 'applied'])
      .select('id,email,stripe_checkout_session_id').maybeSingle();
    if (error || !data) return res.status(409).json({ error: 'we have already received your request.' });
    try {
      return res.json(await checkout({ ...existing, ...data }));
    } catch (error) {
      console.error('stripe checkout error', error);
      return res.status(502).json({ error: error.message || 'could not start payment. try again.' });
    }
  }

  const releaseAt = new Date(Date.now() + RELEASE_MS).toISOString();
  const previousStatus = existing.status;
  const { data, error } = await db.from('invites')
    .update({ name, phone, status: 'confirmed', applied_at: new Date().toISOString(), release_at: releaseAt })
    .eq('id', existing.id).in('status', ['invited', 'applied'])
    .select('id,email,access,quota,level').maybeSingle();
  if (error || !data) return res.status(409).json({ error: 'we have already received your request.' });

  const sent = await sendConfirmPair(
    { to: data.email, name },
    { to: data.email, name, token, access: data.access, quota: data.quota, level: data.level },
    releaseAt
  );
  if (!sent.releaseId) {
    await db.from('invites').update({ status: previousStatus, release_at: null }).eq('id', data.id).eq('status', 'confirmed');
    if (isBusy(sent.error)) return res.status(429).json({ error: 'busy' });
    return res.status(502).json({ error: 'something went wrong. try again.' });
  }
  await db.from('invites').update({ release_email_id: sent.releaseId, token_ciphertext: null }).eq('id', data.id);
  res.json({ ok: true });
}
