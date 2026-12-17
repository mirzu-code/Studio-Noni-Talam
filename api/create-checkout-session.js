import {
  getAppBaseUrl,
  getBooking,
  getCanonicalPrice,
  PaymentError,
  stripeRequest,
  updateBooking,
} from '../server/stripe.js';

function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body);
    } catch {
      return null;
    }
  }
  return null;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'Kaedah tidak dibenarkan.' });
    return;
  }

  const { orderId, checkoutToken } = readBody(req) || {};
  if (
    typeof orderId !== 'string' ||
    !/^(KUIH|STD)-[A-F0-9]{8,32}$/i.test(orderId) ||
    typeof checkoutToken !== 'string' ||
    !/^[0-9a-f-]{36}$/i.test(checkoutToken)
  ) {
    res.status(400).json({ error: 'Maklumat tempahan tidak sah.' });
    return;
  }

  try {
    const booking = await getBooking(orderId, checkoutToken);
    if (!booking) throw new PaymentError(404, 'Tempahan tidak dijumpai.');
    if (booking.status !== 'pending' || booking.paymentStatus !== 'pending') {
      throw new PaymentError(409, 'Tempahan ini tidak lagi menunggu pembayaran.');
    }

    const pricing = await getCanonicalPrice(booking);
    const appUrl = getAppBaseUrl();
    const cancelPath = booking.orderType === 'kuih_order' ? '/tempah-kuih' : '/';
    const form = new URLSearchParams();
    form.set('mode', 'payment');
    form.set('payment_method_types[0]', 'card');
    form.set('client_reference_id', orderId);
    form.set('metadata[orderId]', orderId);
    form.set('metadata[orderType]', booking.orderType);
    form.set('line_items[0][price_data][currency]', 'myr');
    form.set('line_items[0][price_data][unit_amount]', String(pricing.unitAmount));
    form.set('line_items[0][price_data][product_data][name]', pricing.productName);
    form.set('line_items[0][quantity]', String(pricing.quantity));
    form.set('success_url', `${appUrl}/checkout?session_id={CHECKOUT_SESSION_ID}`);
    form.set('cancel_url', `${appUrl}${cancelPath}?payment=cancelled`);
    form.set('expires_at', String(Math.floor(Date.now() / 1000) + 60 * 60));

    const session = await stripeRequest('checkout/sessions', {
      method: 'POST',
      body: form.toString(),
      idempotencyKey: `booking-${orderId}`,
    });
    if (!session.url) throw new Error('Stripe did not return a Checkout URL.');

    const updated = await updateBooking(orderId, {
      paymentMethod: 'STRIPE',
      total: pricing.total / 100,
      package: pricing.package,
      checkoutSessionId: session.id,
    }, true);
    if (!updated) throw new PaymentError(409, 'Tempahan tidak lagi tersedia untuk pembayaran.');

    res.status(200).json({ url: session.url });
  } catch (error) {
    if (error instanceof PaymentError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    console.error('Unable to create Stripe Checkout session:', error);
    res.status(500).json({ error: 'Tidak dapat memulakan pembayaran Stripe. Sila cuba lagi.' });
  }
}
