import { db, guard, stripe, openToken, sendConfirmPair, RELEASE_MS } from '../../api/_lib.js';

export default async function handler(req, res) {
  if (!guard(req, res, 'POST', true)) return;
  const id = Number(req.body?.id);
  const paymentRequired = req.body?.payment_required;
  const descendantsPaymentRequired = req.body?.descendants_payment_required;
  if (!Number.isInteger(id) || id <= 0 || typeof paymentRequired !== 'boolean' || typeof descendantsPaymentRequired !== 'boolean') {
    return res.status(400).json({ error: 'missing payment settings.' });
  }

  const { data: invite, error: readError } = await db.from('invites')
    .select('id,name,email,status,access,quota,level,paid_at,stripe_checkout_session_id,token_ciphertext')
    .eq('id', id).neq('status', 'revoked').maybeSingle();
  if (readError || !invite) return res.status(404).json({ error: 'this person is not on the list.' });

  const { error } = await db.from('invites').update({
    payment_required: paymentRequired,
    descendants_payment_required: descendantsPaymentRequired
  }).eq('id', id).neq('status', 'revoked');
  if (error) return res.status(400).json({ error: error.message });

  if (!paymentRequired && invite.stripe_checkout_session_id && stripe) {
    await stripe.checkout.sessions.expire(invite.stripe_checkout_session_id).catch(() => {});
  }

  if (!paymentRequired && invite.status === 'applied' && !invite.paid_at) {
    let token;
    try { token = openToken(invite.token_ciphertext); }
    catch (e) { return res.status(500).json({ error: 'could not release this invite. ask them to reopen their original link.' }); }
    const releaseAt = new Date(Date.now() + RELEASE_MS).toISOString();
    const { data: confirmed } = await db.from('invites').update({ status: 'confirmed', release_at: releaseAt })
      .eq('id', id).eq('status', 'applied').select('id').maybeSingle();
    if (confirmed) {
      const sent = await sendConfirmPair(
        { to: invite.email, name: invite.name },
        { to: invite.email, name: invite.name, token, access: invite.access, quota: invite.quota, level: invite.level },
        releaseAt
      );
      if (!sent.releaseId) {
        await db.from('invites').update({ status: 'applied', release_at: null }).eq('id', id).eq('status', 'confirmed');
        return res.status(502).json({ error: 'payment was removed, but the confirmation email failed. save these settings again to retry.' });
      }
      await db.from('invites').update({ release_email_id: sent.releaseId, token_ciphertext: null }).eq('id', id);
    }
  }

  res.json({ ok: true });
}
