import { createClient } from "@supabase/supabase-js";
import { Resend } from "resend";
import Stripe from "stripe";
import crypto from "node:crypto";

export const db = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY,
  { auth: { persistSession: false } },
);
export const stripe = process.env.STRIPE_SECRET_KEY
  ? new Stripe(process.env.STRIPE_SECRET_KEY)
  : null;
const resend = new Resend(process.env.RESEND_API_KEY);

export const newToken = () => crypto.randomBytes(24).toString("base64url");
export const hash = (t) => crypto.createHash("sha256").update(t).digest("hex");
export const bearer = (req) =>
  (req.headers.authorization || "").replace(/^Bearer /, "").trim();
export const emailOk = (e) => /^\S+@\S+\.\S+$/.test(e) && e.length < 255;
export const PAYMENT_AMOUNT = 2500;
export const PAYMENT_CURRENCY = "gbp";
export const LIST_CLOSED = false;
export const LIST_FULL =
  "the list is now full and new submissions can't be accepted.";
export const INVITE_DEADLINE = Date.parse("2026-12-31T17:00:00+00:00");
export const invitesClosed = (now = Date.now()) => now >= INVITE_DEADLINE;
export const INVITES_CLOSED_MESSAGE =
  "guest invitations closed at 17:00 on 31 December.";

function encryptionKey() {
  const key = Buffer.from(process.env.TOKEN_ENCRYPTION_KEY || "", "base64");
  if (key.length !== 32)
    throw new Error(
      "TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key.",
    );
  return key;
}

export function sealToken(token) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([
    cipher.update(token, "utf8"),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString(
    "base64url",
  );
}

export function openToken(value) {
  const packed = Buffer.from(value, "base64url");
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    encryptionKey(),
    packed.subarray(0, 12),
  );
  decipher.setAuthTag(packed.subarray(12, 28));
  return Buffer.concat([
    decipher.update(packed.subarray(28)),
    decipher.final(),
  ]).toString("utf8");
}

export function isAdmin(req) {
  const secret = process.env.ADMIN_SECRET;
  if (!secret) return false;
  const a = Buffer.from(hash(String(req.headers["x-admin-secret"] || "")));
  const b = Buffer.from(hash(secret));
  return crypto.timingSafeEqual(a, b);
}

export function guard(req, res, method, admin = false) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== method) {
    res.status(405).json({ error: "method not allowed." });
    return false;
  }
  if (admin && !isAdmin(req)) {
    res.status(401).json({ error: "wrong admin password." });
    return false;
  }
  return true;
}

const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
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
  const shown = String(name || "").toLowerCase();
  const safeName = esc(shown);
  const paymentText = paymentRequired
    ? "\n\na £25 non-refundable payment is required to confirm your place"
    : "";
  const paymentHtml = paymentRequired
    ? para("a £25 non-refundable payment is required to confirm your place")
    : "";
  return {
    from: process.env.MAIL_FROM,
    to,
    subject: "you are invited to party like it’s 1999",
    text: `lost nye\n\n${shown}\n\nyou are invited to party like it’s 1999\n\n31.12.26\n\n21:00 - 06:00\n\nas a friend of lost, your ticket is complimentary, and includes three £25 concession tickets for your guests\n\nguests are strongly recommended to arrive before 23:00\n\nplease fill in the form by 31.12.26 at 17:00\n\nenter\n${link}\n\nsee you soon\n\nlost`,
    html: layout(
      [
        para("lost nye"),
        para(esc(shown)),
        para("you are invited to party like it’s 1999"),
        para("31.12.26"),
        para("21:00 - 06:00"),
        para(
          "as a friend of lost, your ticket is complimentary, and includes three £25 concession tickets for your guests",
        ),
        para("guests are strongly recommended to arrive before 23:00"),
        para("please fill in the form by 31.12.26 at 17:00"),
        button(link, "enter"),
        para("see you soon"),
        para("lost", true),
      ].join("\n"),
    ),
  };
}

function guestMessage({ to, name, token, paymentRequired }) {
  const link = `${process.env.SITE_URL}/#token=${token}`;
  const shown = String(name || "").toLowerCase();
  const payment = paymentRequired
    ? "a £25 non-refundable payment is required to confirm your place."
    : "";
  const content = [
    para("lost nye"),
    para(esc(shown)),
    para("you are invited to party like it’s 1999"),
    para("31.12.26"),
    para("21:00 - 06:00"),
    para(
      "to confirm your place on the VIP guest list a donation of £25 is required",
    ),
    para("guests are strongly recommended to arrive before 23:00"),
    para("please fill in the form by 31.12.26 at 17:00"),
    button(link, "enter"),
    para("see you soon"),
    para("lost", true),
  ]
    .filter(Boolean)
    .join("\n");
  return {
    from: process.env.MAIL_FROM,
    to,
    subject: "you are invited to party like it’s 1999",
    text: `lost nye\n\n${shown}\n\nyou are invited to party like it’s 1999\n\n31.12.26\n\n21:00 - 06:00\n\n${paymentRequired ? "to confirm your place a £25 donation is required\n\n" : ""}guests are strongly recommended to arrive before 23:00\n\nplease fill in the form by 31.12.26 at 17:00\n\nenter\n${link}\n\nsee you soon\n\nlost`,
    html: layout(content),
  };
}

function inviteMessage({ to, name, token, access, quota, level }) {
  const link = `${process.env.SITE_URL}/#token=${token}`;
  const shown = String(name || "").toLowerCase();
  const safeName = esc(shown);
  const tier = (access || "standard").toLowerCase();
  const letter = { vvip: "A", vip: "B", standard: "C" }[tier] || "C";
  const canInvite = Number(level) < 3 && Number(quota) > 0;
  const confirmed =
    tier === "standard"
      ? "your place at lost nye party has been confirmed"
      : "your place at lost nye party 31.12 has been confirmed";
  const queue = `on arrival, please join queue ${letter}`;
  const note =
    "this evening is designed to help test our systems. prompt arrival is important. you will be the first to enter lost 02. your participation for this evening helps to prepare for opening night.";
  const lines = [
    `hi ${shown}`,
    "",
    confirmed,
    "",
    "10pm - 6am",
    "",
    "last entry 12am",
    "",
    "we will reveal the address on 31.12 at 12pm",
    "",
    queue,
    "",
  ];
  lines.push(canInvite ? "add your guests" : "enter", link, "");
  lines.push(
    "missed you.",
    "",
    "see you soon.",
    "",
    "lost",
    "",
    "note on our nye party:",
    "",
    note,
  );
  const html = [
    para(`hi ${safeName}`),
    para(confirmed),
    para("10pm - 6am"),
    para("last entry 12am"),
    para("we will reveal the address on 31.12 at 12pm"),
    para(queue),
  ];
  html.push(button(link, canInvite ? "add your guests" : "enter"));
  html.push(
    para("missed you."),
    para("see you soon."),
    para("lost"),
    para("note on our nye party:", false, 36),
    para(note, true),
  );
  return {
    from: process.env.MAIL_FROM,
    to,
    subject: "lost opening night",
    text: lines.join("\n"),
    html: layout(html.join("\n")),
  };
}

function confirmationMessage({ to, name, token }) {
  const link = `${process.env.SITE_URL}/#token=${token}`;
  const shown = String(name || "").toLowerCase();
  return {
    from: process.env.MAIL_FROM,
    to,
    subject: "party like it’s 1999 confirmation",
    text: `hi ${shown}\n\nyour place at party like it’s 1999 is confirmed\n\naddress: 20 john prince's street, W1G 0BJ\n\nmanage your guests\n${link}\n\nlost`,
    html: layout(
      [
        para(`hi ${esc(shown)}`),
        para("your place at party like it’s 1999 is confirmed"),
        para("address: 20 john prince's street, W1G 0BJ"),
        button(link, "manage your guests"),
        para("lost", true),
      ].join("\n"),
    ),
  };
}

const builders = {
  apply: applyMessage,
  guest: guestMessage,
  invite: inviteMessage,
  confirmation: confirmationMessage,
};

export async function sendMany(items, kind = "invite") {
  const build = builders[kind];
  for (let i = 0; i < items.length; i += 100) {
    const { error } = await resend.batch.send(
      items.slice(i, i + 100).map(build),
    );
    if (error) {
      console.error("resend error", error);
      return error;
    }
  }
  return null;
}

export function isBusy(error) {
  if (!error) return false;
  if (
    error.name === "monthly_quota_exceeded" ||
    error.name === "daily_quota_exceeded"
  )
    return false;
  return error.name === "rate_limit_exceeded" || error.statusCode === 429;
}

export async function expireCheckouts(ids) {
  if (!stripe) return;
  for (const id of ids || []) {
    if (!id) continue;
    try {
      await stripe.checkout.sessions.expire(id);
    } catch (error) {
      if (error?.code !== "resource_missing")
        console.error("stripe checkout expire", error);
    }
  }
}
