import {
  db, stripe, openToken, sendMany, PAYMENT_AMOUNT, PAYMENT_CURRENCY
} from './_lib.js';

export const config = { api: { bodyParser: false } };

async function rawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).send('method not allowed');
  if (!stripe) return res.status(503).send('payments are not configured');
  let event;
  try { event = stripe.webhooks.constructEvent(await rawBody(req), req.headers['stripe-signature'], process.env.STRIPE_WEBHOOK_SECRET); }
  catch (error) { return res.status(400).send(`webhook error: ${error.message}`); }
  if (event.type !== 'checkout.session.completed') return res.json({ received: true });

  const session = event.data.object;
  const id = Number(session.metadata?.invite_id || session.client_reference_id);
  if (!Number.isInteger(id) || session.payment_status !== 'paid' || session.amount_total !== PAYMENT_AMOUNT || session.currency !== PAYMENT_CURRENCY) {
    console.error('unexpected paid checkout session', session.id);
    return res.json({ received: true });
  }
  const { data: invite, error } = await db.from('invites').select('id,name,last_name,email,status,stripe_checkout_session_id,paid_at,token_ciphertext').eq('id', id).maybeSingle();
  if (error || !invite || invite.stripe_checkout_session_id !== session.id) return res.status(500).send('invite not found');
  if (invite.status !== 'applied' && !invite.paid_at) {
    await db.from('invites').update({ paid_at: new Date().toISOString(), payment_amount: session.amount_total, payment_currency: session.currency }).eq('id', id).is('paid_at', null);
    return res.json({ received: true });
  }

  let current = invite;
  if (!invite.paid_at) {
    const paymentIntent = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id;
    const { data, error: updateError } = await db.from('invites').update({ status: 'confirmed', paid_at: new Date().toISOString(), payment_amount: session.amount_total, payment_currency: session.currency, stripe_payment_intent_id: paymentIntent }).eq('id', id).eq('status', 'applied').is('paid_at', null).select().maybeSingle();
    if (updateError) return res.status(500).send(updateError.message);
    if (data) current = data;
    else { const { data: saved } = await db.from('invites').select().eq('id', id).single(); current = saved; }
  }
  if (current?.status === 'confirmed' && current.token_ciphertext) {
    let token;
    try { token = openToken(current.token_ciphertext); }
    catch (error) { console.error('could not decrypt paid invite token', id, error); return res.status(500).send('could not send confirmation'); }
    const mailError = await sendMany([{ to: current.email, name: [current.name, current.last_name].filter(Boolean).join(' '), token }], 'confirmation');
    if (mailError) return res.status(500).send('confirmation email failed');
    await db.from('invites').update({ token_ciphertext: null }).eq('id', id).eq('status', 'confirmed');
  }
  res.json({ received: true });
}
