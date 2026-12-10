# Staging test users

Two accounts, one per role. Both are staging-only, and neither password belongs
in this repository: set them in the Supabase dashboard, then delete them when the
staging run is over.

| Role | Email | Purpose | What it must be able to do | What it must not be able to do |
|---|---|---|---|---|
| Admin | `staging-admin@tpms.test` | Owner of the data | Everything: enter production, materials, quality, release; open Settings and Users; export | Nothing is restricted |
| User | `staging-user@tpms.test` | Read-only operator | Open Dashboard, Production, Materials, Quality, Output Release, Reports; export a PDF of any report whose screen it can open | Create, edit or delete any record; open Settings or Users; export a report whose source screen it cannot open |

## Creating them

1. Supabase dashboard, Authentication, Add user, with "Auto confirm".
2. The `profiles` row is created by the app's sign-up flow, or by hand:

       insert into public.profiles (id, username, display_name, role, active)
       values ('<auth user uuid>', 'staging-admin', 'Staging Admin', 'Admin', true);

       insert into public.profiles (id, username, display_name, role, active)
       values ('<auth user uuid>', 'staging-user', 'Staging User', 'User', true);

3. Sign in as each one in the app pointed at staging and confirm the table above.

## Why both roles matter

The interface hides what a role may not do, and the database must refuse it
anyway. The User account is the one that proves the second half: with the UI
bypassed (a direct REST call with that user's token), a write must fail with a
policy error, and a read of a table the role may see must succeed.
