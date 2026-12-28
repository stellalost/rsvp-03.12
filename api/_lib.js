import { createClient } from '@supabase/supabase-js';
import { Resend } from 'resend';
import Stripe from 'stripe';
import crypto from 'node:crypto';

export const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY, { auth: { persistSession: false } });
export const stripe = process.env.STRIPE_SECRET_KEY ? new Stripe(process.env.STRIPE_SECRET_KEY) : null;
const resend = new Resend(process.env.RESEND_API_KEY);

export const newToken = () => crypto.randomBytes(24).toString('base64url');
export const hash = (t) => crypto.createHash('sha256').update(t).digest('hex');
export const bearer = (req) => (req.headers.authorization || '').replace(/^Bearer /, '').trim();
export const emailOk = (e) => /^\S+@\S+\.\S+$/.test(e) && e.length < 255;
export const RELEASE_MS = 15 * 60 * 1000;
export const PAYMENT_AMOUNT = 2500;
export const PAYMENT_CURRENCY = 'gbp';
export const LIST_CLOSED = false;
export const LIST_FULL = 'the list is now full and new submissions can\'t be accepted.';

function encryptionKey() {
  const key = Buffer.from(process.env.TOKEN_ENCRYPTION_KEY || '', 'base64');
  if (key.length !== 32) throw new Error('TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key.');
  return key;
}

export function sealToken(token) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url');
}

export function openToken(value) {
  const packed = Buffer.from(value, 'base64url');
  const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(), packed.subarray(0, 12));
  decipher.setAuthTag(packed.subarray(12, 28));
  return Buffer.concat([decipher.update(packed.subarray(28)), decipher.final()]).toString('utf8');
}

export function isAdmin(req) {
  const secret = process.env.ADMIN_SECRET;
  if (!secret) return false;
  const a = Buffer.from(hash(String(req.headers['x-admin-secret'] || '')));
  const b = Buffer.from(hash(secret));
  return crypto.timingSafeEqual(a, b);
}

export function guard(req, res, method, admin = false) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== method) { res.status(405).json({ error: 'method not allowed.' }); return false; }
  if (admin && !isAdmin(req)) { res.status(401).json({ error: 'wrong admin password.' }); return false; }
  return true;
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const layout = (inner) => `<html><head>
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light only">
<meta name="format-detection" content="address=no,telephone=no">
<style>
  body, table, td { background-color:#000000 !important; color:#ffffff !important; }
  p, a, font { color:#ffffff !important; }
</style>
</head><body bgcolor="#000000" style="margin:0;padding:0;background-color:#000000;color:#ffffff;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#000000" style="background-color:#000000;color:#ffffff;font-family:'Courier New',Courier,monospace;font-size:13px;line-height:1.2;">
<tr><td align="center" bgcolor="#000000" style="background-color:#000000;color:#ffffff;padding:96px 28px 120px;text-align:center;">
<table role="presentation" align="center" width="280" cellpadding="0" cellspacing="0" bgcolor="#000000" style="background-color:#000000;width:280px;max-width:280px;margin:0 auto;">
<tr><td align="center" bgcolor="#000000" style="background-color:#000000;text-align:center;font-family:'Courier New',Courier,monospace;font-size:13px;line-height:1.2;color:#ffffff;">
${inner}
</td></tr>
</table>
</td></tr>
</table>
</body></html>`;
const para = (html, last = false, top) => {
  const marginTop = top ?? (last ? 40 : 0);
  return `<p align="center" style="margin:${marginTop}px 0 ${last ? 0 : 22}px;text-align:center;line-height:1.2;background-color:#000000;color:#ffffff;"><font color="#ffffff">${html}</font></p>`;
};
const button = (link, label) => {
  const safe = esc(link);
  return `<table role="presentation" align="center" cellpadding="0" cellspacing="0" bgcolor="#000000" style="background-color:#000000;margin:36px auto 22px;"><tr><td align="center" bgcolor="#000000" style="background-color:#000000;border:1px solid #ffffff;"><a href="${safe}" style="display:inline-block;padding:10px 22px;font-family:'Courier New',Courier,monospace;font-size:13px;line-height:1.2;color:#ffffff;text-decoration:none;background-color:#000000;border:1px solid #ffffff;"><font color="#ffffff">${esc(label)}</font></a></td></tr></table>`;
};

function applyMessage({ to, name, token, paymentRequired }) {
  const link = `${process.env.SITE_URL}/#token=${token}`;
  const shown = String(name || '').toLowerCase();
  const safeName = esc(shown);
  const paymentText = paymentRequired ? '\n\na £25 non-refundable payment is required to confirm your place' : '';
  const paymentHtml = paymentRequired ? para('a £25 non-refundable payment is required to confirm your place') : '';
  return {
    from: process.env.MAIL_FROM,
    to,
    subject: 'lost preview night',
    text: `hi ${shown}\n\nyou are invited to the lost preview night on 31.12${paymentText}\n\nplease fill in the form by 30.12 at 12pm\n\nenter\n${link}\n\nyou will be the first\n\nlost`,
    html: layout([
      para(`hi ${safeName}`),
      para('you are invited to the lost preview night on 31.12'),
      paymentHtml,
      para('please fill in the form by 30.12 at 12pm'),
      button(link, 'enter'),
      para('you will be the first'),
      para('lost', true)
    ].join('\n'))
  };
}

function ackMessage({ to, name }) {
  const shown = String(name || '').toLowerCase();
  return {
    from: process.env.MAIL_FROM,
    to,
    subject: 'lost preview night reply',
    text: `hi ${shown}\n\nwe have received your reply for lost preview night\n\nyou will be notified shortly with next steps\n\n31.12\n\nlost`,
    html: layout([
      para(`hi ${esc(shown)}`),
      para('we have received your reply for lost preview night'),
      para('you will be notified shortly with next steps'),
      para('31.12'),
      para('lost', true)
    ].join('\n'))
  };
}

function inviteMessage({ to, name, token, access, quota, level }) {
  const link = `${process.env.SITE_URL}/#token=${token}`;
  const shown = String(name || '').toLowerCase();
  const safeName = esc(shown);
  const tier = (access || 'standard').toLowerCase();
  const letter = { vvip: 'A', vip: 'B', standard: 'C' }[tier] || 'C';
  const canInvite = Number(level) < 3 && Number(quota) > 0;
  const confirmed = tier === 'standard'
    ? 'your place at lost preview night has been confirmed'
    : 'your place at lost preview night 31.12 has been confirmed';
  const queue = `on arrival, please join queue ${letter}`;
  const note = 'this evening is designed to help test our systems. prompt arrival is important. you will be the first to enter lost 02. your participation for this evening helps to prepare for opening night.';
  const lines = [
    `hi ${shown}`,
    '',
    confirmed,
    '',
    '10pm - 6am',
    '',
    'last entry 12am',
    '',
    'we will reveal the address on 31.12 at 12pm',
    '',
    queue,
    ''
  ];
  lines.push(canInvite ? 'add your guests' : 'enter', link, '');
  lines.push('missed you.', '', 'see you soon.', '', 'lost', '', 'note on our preview night:', '', note);
  const html = [
    para(`hi ${safeName}`),
    para(confirmed),
    para('10pm - 6am'),
    para('last entry 12am'),
    para('we will reveal the address on 31.12 at 12pm'),
    para(queue)
  ];
  html.push(button(link, canInvite ? 'add your guests' : 'enter'));
  html.push(
    para('missed you.'),
    para('see you soon.'),
    para('lost'),
    para('note on our preview night:', false, 36),
    para(note, true)
  );
  return {
    from: process.env.MAIL_FROM,
    to,
    subject: 'lost opening night',
    text: lines.join('\n'),
    html: layout(html.join('\n'))
  };
}

const builders = { apply: applyMessage, ack: ackMessage, invite: inviteMessage };

// resend batch api takes up to 100 emails per call
export async function sendMany(items, kind = 'invite') {
  const build = builders[kind];
  for (let i = 0; i < items.length; i += 100) {
    const { error } = await resend.batch.send(items.slice(i, i + 100).map(build));
    if (error) {
      console.error('resend error', error);
      return error;
    }
  }
  return null;
}

export async function scheduleInvite(item, when) {
  const { data, error } = await resend.emails.send({ ...inviteMessage(item), scheduledAt: when });
  if (error || !data?.id) {
    console.error('resend schedule error', error);
    return null;
  }
  return data.id;
}

export function isBusy(error) {
  if (!error) return false;
  if (error.name === 'monthly_quota_exceeded' || error.name === 'daily_quota_exceeded') return false;
  return error.name === 'rate_limit_exceeded' || error.statusCode === 429;
}

// both emails in one request, so a crowd uses half as many asks
export async function sendConfirmPair(ackItem, inviteItem, when) {
  const { data, error } = await resend.batch.send([
    ackMessage(ackItem),
    { ...inviteMessage(inviteItem), scheduledAt: when }
  ]);
  if (error) {
    console.error('resend confirm error', error);
    return { error };
  }
  const rows = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [];
  const releaseId = rows[1]?.id;
  if (!releaseId) return { error: { message: 'the confirmation email was not accepted.' } };
  return { releaseId };
}

export async function cancelScheduled(ids) {
  if (!ids?.length || typeof resend.emails?.cancel !== 'function') return;
  for (const id of ids) {
    if (!id) continue;
    try {
      const { error } = await resend.emails.cancel(id);
      if (error) console.error('resend cancel', error);
    } catch (e) {
      console.error('resend cancel', e);
    }
  }
}

export async function expireCheckouts(ids) {
  if (!stripe) return;
  for (const id of ids || []) {
    if (!id) continue;
    try { await stripe.checkout.sessions.expire(id); }
    catch (error) { if (error?.code !== 'resource_missing') console.error('stripe checkout expire', error); }
  }
}
