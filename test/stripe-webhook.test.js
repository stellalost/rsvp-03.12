import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import Stripe from 'stripe';

process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_KEY = 'test';
process.env.RESEND_API_KEY = 're_test';
process.env.STRIPE_SECRET_KEY = 'sk_test_fake';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';

const { default: webhook } = await import('../api/stripe-webhook.js');

test('webhook verifies a restored request stream', async () => {
  const body = Buffer.from(JSON.stringify({ id: 'evt_test', type: 'ping', data: { object: {} } }));
  const req = Object.assign(new EventEmitter(), {
    method: 'POST',
    headers: { 'stripe-signature': Stripe.webhooks.generateTestHeaderString({ payload: body, secret: process.env.STRIPE_WEBHOOK_SECRET }) }
  });
  const res = {
    setHeader() {},
    status(code) { this.statusCode = code; return this; },
    send(value) { this.body = value; },
    json(value) { this.body = value; }
  };

  const handled = webhook(req, res);
  req.emit('data', body.subarray(0, 10));
  req.emit('data', body.subarray(10));
  req.emit('end');
  await handled;

  assert.deepEqual(res.body, { received: true });
});
