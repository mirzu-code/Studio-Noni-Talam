# Stripe Checkout Setup

## Server environment variables

Set these in Vercel Project Settings → Environment Variables. Use test-mode values while testing:

- `STRIPE_SECRET_KEY`: Stripe secret key (`sk_test_...` for testing).
- `STRIPE_WEBHOOK_SECRET`: endpoint signing secret (`whsec_...`).
- `SUPABASE_URL`: the Supabase project URL.
- `SUPABASE_SERVICE_ROLE_KEY`: the Supabase service-role key. Keep it server-only; never add a `VITE_` prefix.
- `APP_BASE_URL`: `https://studio-noni-talam.vercel.app`.

For local development with Vercel Functions, use `vercel dev` and put these values in `.env.local` based on `.env.example`. Vite's `npm run dev` alone does not run the `/api` functions. Never commit `.env.local` or share secret keys in chat.

The app creates these return URLs automatically:

- Payment success: `https://studio-noni-talam.vercel.app/checkout?session_id={CHECKOUT_SESSION_ID}`
- Kuih payment cancellation: `https://studio-noni-talam.vercel.app/tempah-kuih?payment=cancelled`
- Studio payment cancellation: `https://studio-noni-talam.vercel.app/?payment=cancelled`

## Database

In the Supabase SQL Editor, run these migrations in order if they have not already been applied:

1. `supabase/migrations/20261217000000_create_booking_transactions.sql`
2. `supabase/migrations/20261217003000_fix_booking_order_type_column.sql`
3. `supabase/migrations/20261217230000_add_stripe_checkout_columns.sql`

The final migration adds the private checkout token and Stripe session reference used by the server.

## Stripe webhook

In Stripe Dashboard → Developers → Webhooks, add this endpoint:

`https://studio-noni-talam.vercel.app/api/stripe-webhook`

Subscribe to:

- `checkout.session.completed`
- `checkout.session.async_payment_succeeded`
- `checkout.session.expired`

Copy the endpoint signing secret into `STRIPE_WEBHOOK_SECRET`, then redeploy Vercel.

## Test

Use Stripe test mode and card `4242 4242 4242 4242`, a future expiry date, and any CVC. Switch to live keys only after test payments and webhook confirmation work.
