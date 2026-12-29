import { db, hash, bearer, guard, sendMany } from './_lib.js';

export default async function handler(req, res) {
  if (!guard(req, res, 'POST')) return;
  const token = bearer(req);
  const name = String(req.body?.name || '').trim().slice(0, 100);
  if (!token || !name) return res.status(400).json({ error: 'enter your name.' });
  const { data: me } = await db.from('invites').select('id,status,email').eq('token_hash', hash(token)).neq('status', 'revoked').maybeSingle();
  if (!me) return res.status(404).json({ error: 'this link is not valid or has been cancelled.' });
  if (me.status !== 'confirmed') return res.status(400).json({ error: me.status === 'invited' ? 'confirm your name first.' : 'we have received your request and will get back to you.' });
  const { data, error } = await db.from('invites').update({ name }).eq('id', me.id).eq('status', 'confirmed').select('id,email').maybeSingle();
  if (error || !data) return res.status(404).json({ error: 'this link is not valid or has been cancelled.' });
  const mailError = await sendMany([{ to: data.email, name, token }], 'confirmation');
  if (mailError) console.error('confirmation email failed', data.id, mailError);
  res.json({ ok: true });
}
