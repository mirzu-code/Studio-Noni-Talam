-- Repair existing bookings tables that predate the orderType/paymentStatus fields.
alter table public.bookings
  add column if not exists "orderType" text,
  add column if not exists "paymentStatus" text;

update public.bookings
set "orderType" = case
  when "orderId" like 'KUIH-%' or package ->> 'orderType' = 'kuih_order'
    then 'kuih_order'
  else 'studio_booking'
end
where "orderType" is null;

update public.bookings
set "paymentStatus" = case
  when status = 'approved' then 'paid'
  when status = 'cancelled' then 'cancelled'
  else 'pending'
end
where "paymentStatus" is null;

alter table public.bookings
  alter column "orderType" set default 'studio_booking',
  alter column "orderType" set not null,
  alter column "paymentStatus" set default 'pending',
  alter column "paymentStatus" set not null;

create or replace view public.booking_slot_availability as
select
  "bookingDate",
  "bookingTime",
  sum(
    case
      when package ->> 'pax' ~ '^[1-4]$' then (package ->> 'pax')::integer
      else 0
    end
  )::integer as booked_pax
from public.bookings
where "orderType" = 'studio_booking'
  and coalesce(status, 'pending') <> 'cancelled'
group by "bookingDate", "bookingTime";

grant select on public.booking_slot_availability to anon, authenticated;

notify pgrst, 'reload schema';
