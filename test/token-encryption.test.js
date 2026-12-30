import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_KEY = 'test';
process.env.RESEND_API_KEY = 're_test';
process.env.TOKEN_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');

const { sealToken, openToken, INVITE_DEADLINE, invitesClosed } = await import('../api/_lib.js');

test('guest invitations close at 23:00 London time on 30 December 2026', () => {
  assert.equal(invitesClosed(INVITE_DEADLINE - 1), false);
  assert.equal(invitesClosed(INVITE_DEADLINE), true);
});

test('payment handoff tokens are encrypted and authenticated', () => {
  const token = 'private-invite-token';
  const sealed = sealToken(token);
  assert.notEqual(sealed, token);
  assert.equal(openToken(sealed), token);
  assert.throws(() => openToken(sealed.slice(0, -1) + (sealed.endsWith('A') ? 'B' : 'A')));
});
