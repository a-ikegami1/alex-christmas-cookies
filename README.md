# Christmas Cookie Club

A vintage Christmas booking website powered by Supabase.

## Setup
1. Create a Supabase project.
2. Run `schema.sql` in the Supabase SQL Editor.
3. In Authentication > Users, invite or create your own admin user.
4. Replace the two placeholders in `config.js` with your Project URL and publishable/anon key (never a service-role key).
5. In the SQL Editor, add your admin account to `admins` using:
   `insert into public.admins(user_id) select id from auth.users where email = 'YOUR_EMAIL';`
6. Insert your available delivery slots, e.g.:
   `insert into public.slots(starts_at) values ('2026-12-19 14:00:00-05'), ('2026-12-19 15:00:00-05');`
7. Upload the files to a public GitHub repository, then enable Settings > Pages > Deploy from a branch > main / (root).
8. Test a public booking, verify the slot disappears, and sign in to the Admin tab.

Times are stored as timestamptz; displayed in America/New_York. Change TIME_ZONE in app.js if necessary.

Note: This lightweight friends-only app uses public read access to *available slots only*, with bookings private. The database prevents double bookings. To reduce spam, the public booking RPC has a basic 3-bookings-per-hour-per-name limit, but it is not a substitute for CAPTCHA/rate limiting at the network edge. Avoid collecting unnecessary sensitive addresses.
