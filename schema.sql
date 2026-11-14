-- Paste this whole file into the Supabase SQL Editor and run it.
begin;

create table if not exists public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);
create table if not exists public.slots (
  id bigint generated always as identity primary key,
  starts_at timestamptz not null unique,
  active boolean not null default true
);
create table if not exists public.bookings (
  id bigint generated always as identity primary key,
  slot_id bigint not null unique references public.slots(id) on delete restrict,
  guest_name text not null check (char_length(guest_name) between 2 and 80),
  location text not null default '',
  notes text not null default '' check (char_length(notes) <= 500),
  status text not null default 'scheduled' check (status in ('scheduled', 'delivered')),
  created_at timestamptz not null default now()
);

-- Keep addresses already on file and allow legacy bookings without one.
alter table public.bookings alter column location set default '';
alter table public.bookings drop constraint if exists bookings_location_check;
create index if not exists bookings_created_idx on public.bookings(created_at);

alter table public.admins enable row level security;
alter table public.slots enable row level security;
alter table public.bookings enable row level security;

revoke all on public.admins, public.slots, public.bookings from public, anon, authenticated;
drop policy if exists "Admins read own admin membership" on public.admins;
drop policy if exists "Admins see slots" on public.slots;
drop policy if exists "Admins see bookings" on public.bookings;
drop policy if exists "Admins update bookings" on public.bookings;
drop policy if exists "Admins delete bookings" on public.bookings;

create or replace function public.is_cookie_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.admins a
    join auth.sessions s on s.user_id = a.user_id
    where a.user_id = (select auth.uid())
      and s.id::text = (select auth.jwt()->>'session_id')
      and (s.not_after is null or s.not_after > now())
  );
$$;

create or replace function public.available_cookie_slots()
returns table(id bigint, starts_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select s.id, s.starts_at
  from public.slots s
  where s.active and s.starts_at > now()
    and s.starts_at = date_bin(interval '15 minutes', s.starts_at, timestamptz '2000-01-01 00:00+00')
    and not exists (
      select 1 from public.bookings b join public.slots booked on booked.id = b.slot_id
      where booked.starts_at > s.starts_at - interval '15 minutes'
        and booked.starts_at < s.starts_at + interval '15 minutes'
    )
  order by s.starts_at;
$$;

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

create or replace function public.cookie_admin_overview()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_cookie_admin() then
    raise insufficient_privilege using message = 'Admin sign-in required.';
  end if;

  return jsonb_build_object(
    'slots', coalesce((
      select jsonb_agg(jsonb_build_object('id', s.id, 'starts_at', s.starts_at, 'active', s.active)
        order by s.starts_at)
      from public.slots s where s.starts_at > now()
    ), '[]'::jsonb),
    'bookings', coalesce((
      select jsonb_agg(jsonb_build_object('id', b.id, 'slot_id', b.slot_id, 'guest_name', b.guest_name,
        'location', b.location, 'notes', b.notes, 'status', b.status, 'starts_at', s.starts_at)
        order by s.starts_at)
      from public.bookings b join public.slots s on s.id = b.slot_id
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.set_cookie_availability(
  p_date date, p_start time, p_end time, p_open boolean
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_start timestamptz := (p_date + p_start) at time zone 'America/New_York';
  v_end timestamptz := (p_date + p_end) at time zone 'America/New_York';
begin
  if not public.is_cookie_admin() then
    raise insufficient_privilege using message = 'Admin sign-in required.';
  end if;

  if v_start is null or v_end is null or p_open is null or not isfinite(v_start) or not isfinite(v_end)
      or p_start >= p_end or p_start >= time '24:00' or v_start >= v_end
      or extract(epoch from p_start)::numeric % 900 <> 0
      or extract(epoch from p_end)::numeric % 900 <> 0 then
    raise exception 'Use a start and end on the quarter hour, with the end after the start.' using errcode = '22023';
  end if;

  -- Reject nonexistent local times during the spring clock change.
  if (v_start at time zone 'America/New_York') <> p_date + p_start
      or (v_end at time zone 'America/New_York') <> p_date + p_end then
    raise exception 'Choose times outside the clock change.' using errcode = '22023';
  end if;

  if v_start <= clock_timestamp() then
    raise exception 'Choose a start time in the future.' using errcode = '22023';
  end if;

  if p_open then
    insert into public.slots (starts_at)
    select slot from generate_series(v_start, v_end - interval '15 minutes', interval '15 minutes') as slot
    order by slot
    on conflict (starts_at) do update set active = true;
  else
    update public.slots
    set active = false
    where id in (
      select id from public.slots where starts_at >= v_start and starts_at < v_end
      order by starts_at for update
    );
  end if;
end;
$$;

create or replace function public.set_cookie_slot(p_slot_id bigint, p_open boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_cookie_admin() then
    raise insufficient_privilege using message = 'Admin sign-in required.';
  end if;
  update public.slots set active = p_open
  where id = p_slot_id and starts_at > clock_timestamp() and p_open is not null;
  if not found then
    raise exception 'This time can no longer be changed.' using errcode = '22023';
  end if;
end;
$$;

create or replace function public.manage_cookie_booking(p_booking_id bigint, p_action text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_cookie_admin() then
    raise insufficient_privilege using message = 'Admin sign-in required.';
  end if;

  case p_action
    when 'cancel' then delete from public.bookings where id = p_booking_id;
    when 'complete' then update public.bookings set status = 'delivered' where id = p_booking_id;
    when 'undo' then update public.bookings set status = 'scheduled' where id = p_booking_id;
    else raise exception 'Choose a booking action.' using errcode = '22023';
  end case;
end;
$$;

revoke execute on function public.is_cookie_admin(), public.available_cookie_slots(),
  public.book_cookie_delivery(bigint,text,text,text), public.cookie_admin_overview(),
  public.set_cookie_availability(date,time,time,boolean), public.set_cookie_slot(bigint,boolean),
  public.manage_cookie_booking(bigint,text)
from public, anon, authenticated;
grant execute on function public.available_cookie_slots(), public.book_cookie_delivery(bigint,text,text,text)
to anon, authenticated;
grant execute on function public.cookie_admin_overview(),
  public.set_cookie_availability(date,time,time,boolean), public.set_cookie_slot(bigint,boolean),
  public.manage_cookie_booking(bigint,text)
to authenticated;

-- Remove the original delivery overload if upgrading from the first release.
drop function if exists public.book_cookie_slot(bigint,text,text,text);

-- Re-running this keeps any slots the admin has closed.
insert into public.slots (starts_at)
select slot
from (values
  ('2026-12-06 11:00'::timestamp, '2026-12-06 22:00'::timestamp),
  ('2026-12-07 17:00', '2026-12-07 22:00'),
  ('2026-12-08 17:00', '2026-12-08 22:00'),
  ('2026-12-09 17:00', '2026-12-09 22:00'),
  ('2026-12-10 11:00', '2026-12-10 22:00')
) as days(opens, closes)
cross join lateral generate_series(
  opens at time zone 'America/New_York',
  (closes at time zone 'America/New_York') - interval '15 minutes',
  interval '15 minutes'
) as slot
on conflict (starts_at) do nothing;

commit;
