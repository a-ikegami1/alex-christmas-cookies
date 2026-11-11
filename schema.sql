-- Run once in Supabase SQL Editor.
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
  location text not null check (char_length(location) between 3 and 240),
  notes text not null default '' check (char_length(notes) <= 500),
  status text not null default 'scheduled' check (status in ('scheduled','delivered')),
  created_at timestamptz not null default now()
);
create index if not exists bookings_created_idx on public.bookings(created_at);
create or replace function public.is_cookie_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.admins where user_id = (select auth.uid()));
$$;

alter table public.admins enable row level security;
alter table public.slots enable row level security;
alter table public.bookings enable row level security;

revoke all on public.admins from anon, authenticated;
revoke all on public.bookings from anon, authenticated;
revoke all on public.slots from anon, authenticated;
grant select on public.slots to authenticated;
grant select, update, delete on public.bookings to authenticated;
grant select on public.admins to authenticated;

create policy "Admins read own admin membership" on public.admins for select to authenticated using (user_id = (select auth.uid()));
create policy "Admins see slots" on public.slots for select to authenticated using ((select public.is_cookie_admin()));
create policy "Admins see bookings" on public.bookings for select to authenticated using ((select public.is_cookie_admin()));
create policy "Admins update bookings" on public.bookings for update to authenticated using ((select public.is_cookie_admin())) with check ((select public.is_cookie_admin()));
create policy "Admins delete bookings" on public.bookings for delete to authenticated using ((select public.is_cookie_admin()));

-- Only return slot IDs and times. Never expose guest details publicly.
create or replace function public.available_cookie_slots()
returns table(id bigint, starts_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select s.id, s.starts_at from public.slots s
  where s.active and s.starts_at > now()
  and not exists (select 1 from public.bookings b where b.slot_id = s.id)
  order by s.starts_at;
$$;

-- Atomic booking: unique(slot_id) prevents races and double-bookings.
create or replace function public.book_cookie_slot(p_slot_id bigint, p_name text, p_location text, p_notes text default '')
returns void language plpgsql security definer set search_path = '' as $$
declare v_name text := trim(coalesce(p_name,''));
        v_location text := trim(coalesce(p_location,''));
        v_notes text := trim(coalesce(p_notes,''));
begin
  if char_length(v_name) not between 2 and 80 or char_length(v_location) not between 3 and 240 or char_length(v_notes) > 500 then
    raise exception 'Please check your name, location, and notes.';
  end if;
  if not exists(select 1 from public.slots where id = p_slot_id and active and starts_at > now()) then
    raise exception 'This delivery slot is no longer available.';
  end if;
  -- Lightweight abuse guard, not an IP-based rate limit.
  if (select count(*) from public.bookings where lower(guest_name) = lower(v_name) and created_at > now() - interval '1 hour') >= 3 then
    raise exception 'Too many recent bookings for this name.';
  end if;
  insert into public.bookings(slot_id,guest_name,location,notes)
  values (p_slot_id,v_name,v_location,v_notes);
exception when unique_violation then
  raise exception 'Someone just booked that time. Please select another.';
end;
$$;

revoke execute on function public.is_cookie_admin() from public, anon;
grant execute on function public.is_cookie_admin() to authenticated;
revoke execute on function public.available_cookie_slots() from public;
grant execute on function public.available_cookie_slots() to anon, authenticated;
revoke execute on function public.book_cookie_slot(bigint,text,text,text) from public;
grant execute on function public.book_cookie_slot(bigint,text,text,text) to anon, authenticated;
