import { db, hash, newToken, bearer, emailOk, guard, sendMany, invitesClosed, INVITES_CLOSED_MESSAGE } from './_lib.js';

export default async function handler(req, res) {
  if (!guard(req, res, 'POST')) return;
  if (invitesClosed()) return res.status(403).json({ error: INVITES_CLOSED_MESSAGE });
  const token = bearer(req);
  const guests = req.body?.guests;
  if (!token || !Array.isArray(guests) || guests.length < 1 || guests.length > 3000) return res.status(400).json({ error: 'that is more guests than you have left.' });
  const clean = guests.map((g) => ({ name: String(g.name || '').trim().slice(0, 100), email: String(g.email || '').trim().toLowerCase() }));
  if (clean.some((g) => !g.name || !emailOk(g.email))) return res.status(400).json({ error: 'each guest needs a name and a valid email.' });
  if (new Set(clean.map((g) => g.email)).size !== clean.length) return res.status(400).json({ error: 'you entered the same email twice.' });

  const { data: ticketMatches, error: ticketError } = await db.from('ticket_buyer_emails').select('email').in('email', clean.map((g) => g.email));
  if (ticketError) return res.status(503).json({ error: 'ticket lookup unavailable. please try again later.' });
  if (ticketMatches?.length) return res.status(409).json({ error: 'someone on this invite list has already bought a ticket.' });

  const raw = clean.map(() => newToken());
  const payload = clean.map((g, i) => ({ ...g, token_hash: hash(raw[i]) }));
  const { data, error } = await db.rpc('add_guests', { p_token_hash: hash(token), p_guests: payload });
  if (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'already on the list' });
    return res.status(400).json({ error: error.message });
  }
  const byEmail = new Map((data || []).map((row) => [row.email, row]));
  const mailError = await sendMany(clean.map((g, i) => ({
    to: g.email,
    name: g.name,
    token: raw[i],
    paymentRequired: !!byEmail.get(g.email)?.payment_required
  })), 'guest');
  if (mailError) {
    if (data?.length) await db.from('invites').delete().in('id', data.map((row) => row.id));
    return res.status(502).json({ error: 'the emails did not send. these guests were not added. try again.' });
  }
  res.json({ ok: true });
}
