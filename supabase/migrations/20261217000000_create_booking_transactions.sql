-- Booking orders and payment progress for kuih orders and studio sessions.
create table if not exists public.bookings (
  "orderId" text primary key,
  "date" text not null default '',
  package jsonb not null default '{}'::jsonb,
  "orderType" text not null default 'studio_booking',
  "bookingDate" text not null,
  "bookingTime" text not null,
  "customerName" text not null,
  "customerPhone" text not null,
  "paymentMethod" text not null default '',
  total numeric(10, 2) not null default 0,
  status text not null default 'pending',
  "paymentStatus" text not null default 'pending'
);

alter table public.bookings
  add column if not exists "orderId" text,
  add column if not exists "date" text not null default '',
  add column if not exists package jsonb not null default '{}'::jsonb,
  add column if not exists "orderType" text not null default 'studio_booking',
  add column if not exists "bookingDate" text not null default '',
  add column if not exists "bookingTime" text not null default '',
  add column if not exists "customerName" text not null default '',
  add column if not exists "customerPhone" text not null default '',
  add column if not exists "paymentMethod" text not null default '',
  add column if not exists total numeric(10, 2) not null default 0,
  add column if not exists status text not null default 'pending',
  add column if not exists "paymentStatus" text not null default 'pending';

create unique index if not exists bookings_order_id_unique
  on public.bookings ("orderId");

alter table public.bookings enable row level security;

grant insert on public.bookings to anon, authenticated;
grant select, update, delete on public.bookings to authenticated;

-- Replace legacy policies so no earlier public read/update policy exposes booking data.
do $$
declare
  policy_name text;
begin
  for policy_name in
    select policyname
    from pg_policies
    where schemaname = 'public'
      and tablename = 'bookings'
  loop
    execute format('drop policy %I on public.bookings', policy_name);
  end loop;
end $$;

create policy "Customers can create pending bookings"
  on public.bookings
  for insert
  to anon, authenticated
  with check (
    status = 'pending'
    and "paymentStatus" = 'pending'
    and "orderType" in ('studio_booking', 'kuih_order')
    and total >= 0
    and (
      "orderType" <> 'studio_booking'
      or package ->> 'pax' ~ '^[1-4]$'
    )
  );

create policy "Admins can read bookings"
  on public.bookings
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.admin_users
      where lower(email) = lower(auth.jwt() ->> 'email')
    )
  );

create policy "Admins can update bookings"
  on public.bookings
  for update
  to authenticated
  using (
    exists (
      select 1
      from public.admin_users
      where lower(email) = lower(auth.jwt() ->> 'email')
    )
  )
  with check (
    exists (
      select 1
      from public.admin_users
      where lower(email) = lower(auth.jwt() ->> 'email')
    )
  );

create policy "Admins can delete bookings"
  on public.bookings
  for delete
  to authenticated
  using (
    exists (
      select 1
      from public.admin_users
      where lower(email) = lower(auth.jwt() ->> 'email')
    )
  );

-- This public view exposes only studio slot counts, never customer details.
create or replace view public.booking_slot_availability as
select
  "bookingDate",
  "bookingTime",
  sum(
    case
      when package ->> 'pax' ~ '^[0-9]+$' then (package ->> 'pax')::integer
      else 0
    end
  )::integer as booked_pax
from public.bookings
where "orderType" = 'studio_booking'
  and coalesce(status, 'pending') <> 'cancelled'
group by "bookingDate", "bookingTime";

grant select on public.booking_slot_availability to anon, authenticated;
