-- Run after the delivery version is live. This removes the ability to book without an address.
begin;

drop function if exists public.book_cookie_slot(bigint,text,text);

commit;
