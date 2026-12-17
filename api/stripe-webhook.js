import { createHmac, timingSafeEqual } from 'node:crypto';
import { markCheckoutExpired, markCheckoutPaid } from '../server/stripe.js';

export const config = {
  api: { bodyParser: false },
};

async function getRawBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

function isValidStripeSignature(payload, signatureHeader, secret) {
  const parts = signatureHeader.split(',').map(part => part.split('='));
  const timestamp = parts.find(([key]) => key === 't')?.[1];
  const signatures = parts.filter(([key]) => key === 'v1').map(([, value]) => value);
  const timestampSeconds = Number(timestamp);

  if (
    !Number.isSafeInteger(timestampSeconds) ||
    Math.abs(Date.now() / 1000 - timestampSeconds) > 300 ||
    signatures.length === 0
  ) {
    return false;
  }

  const expected = createHmac('sha256', secret)
    .update(Buffer.concat([Buffer.from(`${timestamp}.`), payload]))
    .digest();

  return signatures.some(signature => {
    if (!/^[a-f0-9]{64}$/i.test(signature)) return false;
    const received = Buffer.from(signature, 'hex');
    return received.length === expected.length && timingSafeEqual(received, expected);
  });
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).send('Method not allowed.');
    return;
  }

  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  const signature = req.headers['stripe-signature'];
  if (!webhookSecret || typeof signature !== 'string') {
    res.status(400).send('Missing webhook configuration or signature.');
    return;
  }

  let event;
  try {
    const payload = await getRawBody(req);
    if (!isValidStripeSignature(payload, signature, webhookSecret)) {
      res.status(400).send('Invalid Stripe signature.');
      return;
    }
    event = JSON.parse(payload.toString('utf8'));
  } catch (error) {
    console.error('Unable to verify Stripe webhook:', error);
    res.status(400).send('Invalid webhook payload.');
    return;
  }

  try {
    const session = event.data?.object;
    if (
      ['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(event.type) &&
      session?.payment_status === 'paid'
    ) {
      await markCheckoutPaid(session);
    } else if (event.type === 'checkout.session.expired') {
      await markCheckoutExpired(session);
    }
    res.status(200).json({ received: true });
  } catch (error) {
    console.error('Unable to process Stripe webhook:', error);
    res.status(500).json({ error: 'Webhook processing failed.' });
  }
}
