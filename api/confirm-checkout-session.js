import {
  getBookingByOrderId,
  markCheckoutPaid,
  PaymentError,
  stripeRequest,
} from '../server/stripe.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    res.status(405).json({ error: 'Kaedah tidak dibenarkan.' });
    return;
  }

  const sessionId = typeof req.query?.session_id === 'string' ? req.query.session_id : '';
  if (!/^cs_(test|live)_[A-Za-z0-9]+$/.test(sessionId)) {
    res.status(400).json({ error: 'Rujukan pembayaran Stripe tidak sah.' });
    return;
  }

  try {
    const session = await stripeRequest(`checkout/sessions/${encodeURIComponent(sessionId)}`);
    if (
      session.mode !== 'payment' ||
      session.status !== 'complete' ||
      session.payment_status !== 'paid'
    ) {
      throw new PaymentError(409, 'Pembayaran belum disahkan oleh Stripe.');
    }

    const booking = await markCheckoutPaid(session);
    const receipt = { ...booking };
    delete receipt.checkoutToken;
    delete receipt.checkoutSessionId;
    res.status(200).json({ booking: receipt });
  } catch (error) {
    if (error instanceof PaymentError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    console.error('Unable to confirm Stripe Checkout session:', error);
    res.status(500).json({ error: 'Tidak dapat mengesahkan pembayaran. Sila hubungi kami.' });
  }
}
