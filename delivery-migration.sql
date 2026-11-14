-- Run this first on an existing Cookie Club database. Apply enable-delivery.sql after deploying.
begin;

create or replace function public.book_cookie_delivery(
  p_slot_id bigint, p_name text, p_location text, p_notes text default ''
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_name text := trim(coalesce(p_name, ''));
  v_location text := btrim(coalesce(p_location, ''), E' \t\r\n');
  v_notes text := trim(coalesce(p_notes, ''));
  v_start timestamptz;
begin
  if char_length(v_name) not between 2 and 80 or char_length(v_notes) > 500 then
    raise exception 'Check your name and delivery notes.' using errcode = '22023';
  end if;
  if char_length(v_location) not between 3 and 240 then
    raise exception 'Enter a delivery address or location.' using errcode = '22023';
  end if;

  select starts_at into v_start from public.slots
  where id = p_slot_id and active and starts_at > clock_timestamp()
    and starts_at = date_bin(interval '15 minutes', starts_at, timestamptz '2000-01-01 00:00+00')
  for update;

  if not found or exists (
    select 1 from public.bookings b join public.slots s on s.id = b.slot_id
    where s.starts_at > v_start - interval '15 minutes' and s.starts_at < v_start + interval '15 minutes'
  ) then
    raise exception 'That time is no longer available. Pick another one.' using errcode = '23505';
  end if;

  -- Serialize the existing per-name limit across different slots.
  perform pg_advisory_xact_lock(hashtextextended(lower(v_name), 1026));
  if (select count(*) from public.bookings
      where lower(guest_name) = lower(v_name) and created_at > now() - interval '1 hour') >= 3 then
    raise exception 'There are already three recent bookings under that name.' using errcode = 'P0001';
  end if;

  insert into public.bookings(slot_id, guest_name, location, notes)
  values (p_slot_id, v_name, v_location, v_notes);
end;
$$;

revoke execute on function public.book_cookie_delivery(bigint,text,text,text) from public, anon, authenticated;
grant execute on function public.book_cookie_delivery(bigint,text,text,text) to anon, authenticated;

commit;
