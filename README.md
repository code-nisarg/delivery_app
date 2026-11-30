# Layer

A small 3D-print marketplace prototype: customers submit a design, makers accept it, and order progress is advanced manually. Delivery is simulated; the app does not collect live location data.

## Run the demo

```sh
npm install
npm run dev
```

Without Supabase environment variables, the app runs in demo mode and saves sample orders in the current browser.

## Connect Supabase

1. Copy `.env.example` to `.env` and add your Supabase project URL, publishable/anon key, and server-side service-role key.
2. In Supabase SQL Editor, run the migrations in order from `supabase/migrations/`.
3. Keep `SUPABASE_SERVICE_ROLE_KEY` private; it is only used by the Node API.
4. Run `npm run server` in one terminal and `npm run dev` in another.
5. Enable email/password sign-in in Supabase Auth. New accounts can choose Client or Maker, and signed-in users can switch roles from the app.

The API verifies Supabase access tokens and allows each user to manage their own Client/Maker role. Makers can accept and update orders; customers can only see their own orders, while makers see unassigned requests and orders they accepted. Design files are private and accessed through short-lived signed links.

Print requests accept 3D model files, images, and PDF references (up to 50 MB), with an optional comment for the maker. Material and color selections are not collected.
