# Alex’s Christmas Cookie Club

Friends can reserve a 15-minute window for Alex to drop off cookies. They enter a delivery address or location when they book. The password-only admin dashboard shows each reservation and lets Alex change availability, cancel a reservation, or mark it delivered.

## Set up Supabase

1. Open the [SQL Editor](https://supabase.com/dashboard/project/wqtpckrjyymaylzccuzf/sql/new). Paste the entire contents of [schema.sql](schema.sql) and click **Run**. The script also works on a database that has the original Cookie Club schema. It keeps existing reservations and leaves closed times closed if you run it again.
2. In **Authentication → Users**, add a user with the email `cookie-admin@example.com` and the admin password. Enable **Auto Confirm User**. For a different email, use that address in the SQL below and set `COOKIE_ADMIN_EMAIL` on Vercel.
3. Run this in the SQL Editor to give the user admin access.

   ```sql
   insert into public.admins (user_id)
   select id from auth.users
   where lower(email) = 'cookie-admin@example.com'
   on conflict (user_id) do nothing;
   ```

The site signs in to Supabase Auth from the Vercel Function. Put the password in Supabase Auth only. The site uses a short-lived, HTTP-only session cookie. The password and guest details stay out of the public files.

On an existing deployment, run [delivery-migration.sql](delivery-migration.sql) before deploying the delivery version. It adds the delivery booking function without changing existing reservations or availability. Once the new site is live, run [enable-delivery.sql](enable-delivery.sql) to retire the old booking function.

## Delivery schedule

All times are Eastern. Each closing time is the end of the final window.

| Date | Hours |
| --- | --- |
| Sunday, Dec 6, 2026 | 11 AM–10 PM |
| Monday, Dec 7, 2026 | 5–10 PM |
| Tuesday, Dec 8, 2026 | 5–10 PM |
| Wednesday, Dec 9, 2026 | 5–10 PM |
| Thursday, Dec 10, 2026 | 11 AM–10 PM |

For help on either page, click **?** in the navigation.

To change the schedule, open the [live admin dashboard](https://alex-cookie-booking.vercel.app/#admin), sign in, and go to **Edit availability**. Enter a date and a range to open or close, or toggle one unbooked window in the list. Closing a range keeps existing reservations. If you cancel a reservation, its window becomes bookable again if it’s still open and in the future.

## Run locally

Use Node.js 22 or later. Run `npm start` and open [localhost:3000](http://localhost:3000). The local server uses the same Supabase project as the deployed site by default. To test against another project, copy [.env.example](.env.example) to `.env` and set its URL and publishable key there.
