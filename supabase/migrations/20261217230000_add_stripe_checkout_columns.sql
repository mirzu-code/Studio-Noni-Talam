alter table public.bookings
  add column if not exists "checkoutToken" text,
  add column if not exists "checkoutSessionId" text;

create unique index if not exists bookings_checkout_session_id_unique
  on public.bookings ("checkoutSessionId")
  where "checkoutSessionId" is not null;

notify pgrst, 'reload schema';
