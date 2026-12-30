# lost guest list

invite-tree rsvp for lost events. capacity 5000, three levels, configurable guest quotas and free or £25 invitations.

## stack
- frontend: index.html (static, vercel)
- api: /api (vercel serverless functions, node)
- database: supabase postgres (supabase/schema.sql)
- email: resend
- payments: stripe checkout

## env vars (vercel)
SUPABASE_URL, SUPABASE_SERVICE_KEY, RESEND_API_KEY, MAIL_FROM, ADMIN_SECRET, SITE_URL, STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, TICKET_TAILOR_API_KEY, TOKEN_ENCRYPTION_KEY (see .env.example)

`TOKEN_ENCRYPTION_KEY` must be a base64-encoded 32-byte key. Generate one with:

```sh
openssl rand -base64 32
```

## routes
- guest: GET `/api/invite`; POST `/api/apply`, `/api/confirm`, `/api/guests`, `/api/guest-email`, `/api/guest-remove`
- stripe: POST `/api/stripe-webhook`
- admin: GET `/api/admin/list`, `/api/admin/sales`; POST `/api/admin/seed`, `/api/admin/revoke`, `/api/admin/clear`, `/api/admin/quota`, `/api/admin/payment`

Admin routes require the `x-admin-secret` header. Configure Stripe to send `checkout.session.completed` to `/api/stripe-webhook`.

## local demo
Open `index.html` locally or add `?mock` to use the in-memory demo backend.

## todo
- rate limiting / turnstile on guest endpoints
- resend plan that covers the full list
- test end to end with real Stripe and Resend test accounts
