const STUDIO_PACKAGES = {
  1: { title: 'Package 1', pax: 1, price: 100 },
  2: { title: 'Package 2', pax: 2, price: 180 },
  3: { title: 'Package 3', pax: 3, price: 250 },
  4: { title: 'Package 4', pax: 4, price: 300 },
};

const DEFAULT_KUIH_PRICES = {
  'kuih-talam-pandan': { name: 'Talam Pandan Asli (Seri Muka)', prices: { '8x8': 35, '9x9': 45, '10x10': 55 } },
  'talam-keladi-berlauk': { name: 'Talam Keladi Berlauk Harum', prices: { '8x8': 38, '9x9': 48, '10x10': 60 } },
  'talam-suji': { name: 'Talam Suji Gula Melaka Mewah', prices: { '8x8': 36, '9x9': 46, '10x10': 58 } },
  'talam-cendol': { name: 'Talam Cendol Santan Sawit', prices: { '8x8': 35, '9x9': 45, '10x10': 55 } },
  'talam-berlauk-daging': { name: 'Talam Berlauk Daging Kisar Pedas Manis', prices: { '8x8': 42, '9x9': 52, '10x10': 65 } },
  'kuih-lapis-pelangi': { name: 'Kuih Lapis Pelangi Nyaman', prices: { '8x8': 34, '9x9': 44, '10x10': 54 } },
  'box-aneka-talam': { name: 'Platter Gift Box Aneka Mini Talam (25 pcs)', prices: { Standard: 45 } },
};

export class PaymentError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function getSupabaseConfig() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url) throw new PaymentError(503, 'SUPABASE_URL belum ditetapkan pada server.');
  if (!serviceKey) throw new PaymentError(503, 'SUPABASE_SERVICE_ROLE_KEY belum ditetapkan pada server.');
  return { url: url.replace(/\/+$/, ''), serviceKey };
}

function getStripeSecret() {
  const secret = process.env.STRIPE_SECRET_KEY;
  if (!secret) throw new PaymentError(503, 'STRIPE_SECRET_KEY belum ditetapkan pada server.');
  return secret;
}

export function getAppBaseUrl() {
  const value = process.env.APP_BASE_URL;
  if (!value) throw new PaymentError(503, 'APP_BASE_URL belum ditetapkan pada server.');
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new PaymentError(503, 'APP_BASE_URL mesti menggunakan HTTP atau HTTPS.');
  }
  return url.origin;
}

async function supabaseRequest(path, options = {}) {
  const { url, serviceKey } = getSupabaseConfig();
  const response = await fetch(`${url}/rest/v1/${path}`, {
    method: options.method || 'GET',
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
      Prefer: options.prefer || 'return=minimal',
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error('Supabase returned an invalid response.');
    }
  }

  if (!response.ok) {
    const error = new Error(data?.message || `Supabase request failed (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return data;
}

export async function getBooking(orderId, checkoutToken) {
  const query = new URLSearchParams({
    select: '*',
    orderId: `eq.${orderId}`,
    checkoutToken: `eq.${checkoutToken}`,
  });
  const rows = await supabaseRequest(`bookings?${query}`);
  return rows?.[0] || null;
}

export async function getBookingByOrderId(orderId) {
  const query = new URLSearchParams({ select: '*', orderId: `eq.${orderId}` });
  const rows = await supabaseRequest(`bookings?${query}`);
  return rows?.[0] || null;
}

export async function updateBooking(orderId, changes, onlyPending = false) {
  const query = new URLSearchParams({ orderId: `eq.${orderId}` });
  if (onlyPending) query.set('status', 'eq.pending');
  const rows = await supabaseRequest(`bookings?${query}`, {
    method: 'PATCH',
    body: changes,
    prefer: 'return=representation',
  });
  return rows?.[0] || null;
}

export async function stripeRequest(path, options = {}) {
  const response = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: options.method || 'GET',
    headers: {
      Authorization: `Bearer ${getStripeSecret()}`,
      ...(options.body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      ...(options.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}),
    },
    body: options.body,
  });

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(data?.error?.message || `Stripe request failed (${response.status}).`);
    error.status = response.status;
    throw error;
  }
  return data;
}

async function getKuihCatalogItem(kuihId) {
  const query = new URLSearchParams({
    select: 'id,name,prices,defaultPrice,available',
    id: `eq.${kuihId}`,
  });

  try {
    const rows = await supabaseRequest(`kuih_catalog?${query}`);
    return rows?.[0] || DEFAULT_KUIH_PRICES[kuihId] || null;
  } catch (error) {
    if (error.status === 404) return DEFAULT_KUIH_PRICES[kuihId] || null;
    throw error;
  }
}

function toMinorUnits(amount) {
  const value = Number(amount);
  if (!Number.isFinite(value) || value <= 0) {
    throw new PaymentError(400, 'Harga tempahan tidak sah.');
  }
  const minorUnits = Math.round(value * 100);
  if (!Number.isSafeInteger(minorUnits) || minorUnits > 99999999) {
    throw new PaymentError(400, 'Jumlah tempahan melebihi had pembayaran.');
  }
  return minorUnits;
}

export async function getCanonicalPrice(booking) {
  const bookingPackage = booking.package || {};

  if (booking.orderType === 'studio_booking') {
    const studioPackage = STUDIO_PACKAGES[Number(bookingPackage.id)];
    if (!studioPackage) throw new PaymentError(400, 'Pakej studio tidak sah.');
    const unitAmount = toMinorUnits(studioPackage.price);
    return {
      unitAmount,
      quantity: 1,
      total: unitAmount,
      productName: `${studioPackage.title} (${studioPackage.pax} orang)`,
      package: { ...bookingPackage, ...studioPackage },
    };
  }

  if (booking.orderType !== 'kuih_order') {
    throw new PaymentError(400, 'Jenis tempahan tidak disokong.');
  }

  const item = await getKuihCatalogItem(bookingPackage.kuihId);
  if (!item) throw new PaymentError(400, 'Kuih ini tiada dalam katalog yang disahkan.');
  if (item.available === false) throw new PaymentError(409, 'Kuih ini sudah tidak tersedia.');

  const size = bookingPackage.size;
  const unitPrice = item.prices?.[size] ?? (size === 'Standard' ? item.defaultPrice : null);
  const unitAmount = toMinorUnits(unitPrice);
  const quantity = Number(bookingPackage.quantity);
  if (!Number.isSafeInteger(quantity) || quantity < 1) {
    throw new PaymentError(400, 'Kuantiti tempahan tidak sah.');
  }

  const total = unitAmount * quantity;
  if (!Number.isSafeInteger(total) || total > 99999999) {
    throw new PaymentError(400, 'Jumlah tempahan melebihi had pembayaran.');
  }

  const productName = size === 'Standard' ? item.name : `${item.name} (Saiz ${size})`;
  return {
    unitAmount,
    quantity,
    total,
    productName,
    package: {
      ...bookingPackage,
      title: productName,
      kuihName: item.name,
      unitPrice: unitAmount / 100,
      price: total / 100,
    },
  };
}

export async function markCheckoutPaid(session) {
  if (
    session?.mode !== 'payment' ||
    session?.status !== 'complete' ||
    session?.payment_status !== 'paid'
  ) {
    throw new PaymentError(400, 'Pembayaran Stripe belum selesai.');
  }

  const orderId = session?.metadata?.orderId || session?.client_reference_id;
  if (!orderId || session.client_reference_id !== orderId) {
    throw new PaymentError(400, 'Stripe session tiada rujukan tempahan yang sah.');
  }

  const booking = await getBookingByOrderId(orderId);
  if (!booking) throw new PaymentError(404, 'Tempahan tidak dijumpai.');
  if (booking.checkoutSessionId && booking.checkoutSessionId !== session.id) {
    throw new PaymentError(409, 'Stripe session tidak sepadan dengan tempahan.');
  }
  if (booking.status === 'cancelled') {
    throw new PaymentError(409, 'Tempahan ini telah dibatalkan.');
  }

  const updated = await updateBooking(orderId, {
    status: 'approved',
    paymentStatus: 'paid',
    paymentMethod: 'STRIPE',
    checkoutSessionId: session.id,
  });
  if (!updated) throw new Error('Unable to update the paid booking.');
  return updated;
}

export async function markCheckoutExpired(session) {
  const orderId = session?.metadata?.orderId || session?.client_reference_id;
  if (!orderId || session.client_reference_id !== orderId) return;

  const booking = await getBookingByOrderId(orderId);
  if (!booking || booking.status !== 'pending') return;
  if (booking.checkoutSessionId && booking.checkoutSessionId !== session.id) return;

  await updateBooking(orderId, {
    status: 'cancelled',
    paymentStatus: 'cancelled',
  }, true);
}
