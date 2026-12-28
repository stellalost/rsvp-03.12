import {
  db, stripe, openToken, sendConfirmPair, RELEASE_MS, PAYMENT_AMOUNT, PAYMENT_CURRENCY
} from './_lib.js';

export const config = { api: { bodyParser: false } };

function rawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).send('method not allowed');
  if (!stripe || !process.env.STRIPE_WEBHOOK_SECRET) return res.status(500).send('stripe is not configured');

  let event;
  try {
    event = stripe.webhooks.constructEvent(
      await rawBody(req),
      req.headers['stripe-signature'],
      process.env.STRIPE_WEBHOOK_SECRET
    );
  } catch (error) {
    return res.status(400).send(`invalid webhook: ${error.message}`);
  }

  if (event.type !== 'checkout.session.completed') return res.json({ received: true });
  const session = event.data.object;
  const id = Number(session.metadata?.invite_id || session.client_reference_id);
  if (!Number.isInteger(id) || session.payment_status !== 'paid' || session.amount_total !== PAYMENT_AMOUNT || session.currency !== PAYMENT_CURRENCY) {
    console.error('unexpected paid checkout session', session.id);
    return res.status(500).send('unexpected checkout session');
  }

  const { data: invite, error: readError } = await db.from('invites')
    .select('id,name,email,status,access,quota,level,stripe_checkout_session_id,stripe_payment_intent_id,paid_at,release_at,release_email_id,token_ciphertext')
    .eq('id', id).maybeSingle();
  if (readError || !invite || invite.stripe_checkout_session_id !== session.id) {
    console.error('checkout session does not match invite', session.id, readError);
    return res.status(500).send('invite not found');
  }

  const paymentIntent = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id;
  if (invite.status !== 'applied' && !invite.paid_at) {
    await db.from('invites').update({
      paid_at: new Date().toISOString(),
      payment_amount: session.amount_total,
      payment_currency: session.currency,
      stripe_payment_intent_id: paymentIntent
    }).eq('id', id).is('paid_at', null);
    console.error('payment completed after invite was changed', id, invite.status);
    return res.json({ received: true });
  }

  let current = invite;
  if (!invite.paid_at) {
    const releaseAt = new Date(Date.now() + RELEASE_MS).toISOString();
    const { data, error } = await db.from('invites').update({
      status: 'confirmed',
      paid_at: new Date().toISOString(),
      payment_amount: session.amount_total,
      payment_currency: session.currency,
      stripe_payment_intent_id: paymentIntent,
      release_at: releaseAt
    }).eq('id', id).eq('status', 'applied').is('paid_at', null).select().maybeSingle();
    if (error) return res.status(500).send(error.message);
    if (data) current = data;
    else {
      const { data: saved } = await db.from('invites').select().eq('id', id).single();
      current = saved;
    }
  }

  if (!current.release_email_id) {
    let token;
    try { token = openToken(current.token_ciphertext); }
    catch (error) {
      console.error('could not decrypt paid invite token', id, error);
      return res.status(500).send('could not release invite');
    }
    const sent = await sendConfirmPair(
      { to: current.email, name: current.name },
      { to: current.email, name: current.name, token, access: current.access, quota: current.quota, level: current.level },
      current.release_at
    );
    if (!sent.releaseId) return res.status(500).send('confirmation email failed');
    await db.from('invites').update({ release_email_id: sent.releaseId, token_ciphertext: null }).eq('id', id).is('release_email_id', null);
  }

  res.json({ received: true });
}
