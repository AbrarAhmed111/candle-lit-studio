# Candle Lit Studio

Online store and back office for Candle Lit Studio, a candle maker in Quetta selling hand-poured candles across
Pakistan.

Customers browse, fill a cart and order on WhatsApp: nothing is paid on the website, and delivery charges are agreed in
the chat. The owner runs the shop from a dashboard: products, stock, categories, WhatsApp settings, orders entered by
hand, optional finance records and website text. No technical knowledge is needed.

## Features

### Storefront

- **3D candle** on the homepage: it turns from one scent to the next as the page scrolls. Tap to blow it out. It loads
  only when it comes near the screen, and a drawn candle stands in where 3D is not available or the visitor saves data.
- Shop with filters, collections, product pages with photos, sizes, colours, reviews and stock.
- Products can come in several colours. The customer picks one with colour swatches, and the colour follows the item
  through the cart, the order, emails and invoices.
- Cart and wishlist, saved in the browser.
- **Buy now on WhatsApp** on every product page, and **Continue with WhatsApp** in the cart. Both open the business chat
  with the order written out (product, size, colour, price, quantity, subtotals, links and totals). The customer checks
  it and presses send. There is no checkout and no online payment.
- Order tracking by order number and phone, and cancellation requests before dispatch, for orders the team entered.
- Accounts with Google or email sign-in: profile, saved addresses, order history and reorder.
- Reviews with photos, newsletter sign-up, contact form, FAQ, policies, sitemap and SEO tags.

### Dashboard (`/admin`)

- **Overview**: catalogue counts, WhatsApp inquiry clicks (measured automatically, never counted as sales), optional
  finance figures, and a "Today" list of orders to confirm and parcels to send.
- **Orders** agreed on WhatsApp and entered by hand: paste the customer's message to fill the order, one clear next step
  per order, dispatch with courier and tracking ID, edit items, cancel, invoices and packing slips (PDF or print),
  internal notes, full history, undo.
- **Products**: sizes, prices, colours (with ready-made swatches), stock with history, photos, bulk edits and
  spreadsheet import. Every colour of a size shares its stock. **Categories** too.
- **Discounts**: coupons with limits (total uses, per customer, first order, minimum, dates, chosen candles), and timed
  sales. The database enforces every coupon rule, so a code cannot be reused past its limits.
- **Customers** with notes, VIP and blocked status.
- **Reviews** moderation, **Messages** (email templates and sent log), **Newsletter** with scheduling.
- **Website** text editor: hero, about page and policies.
- **Finance** (optional, off by default): revenue and expenses typed in by the owner, with an estimated profit.
- **Reports**, **Activity** log, **Team** with per-module access for managers, and **Settings** (store details, WhatsApp
  ordering, finance switch, couriers).

## Tech stack

| Part                  | Choice                                                                        |
| --------------------- | ----------------------------------------------------------------------------- |
| Framework             | Next.js 15 (App Router), React 18, TypeScript                                 |
| Styling               | Tailwind CSS                                                                  |
| State                 | Redux Toolkit (cart, wishlist)                                                |
| 3D                    | three.js, loaded only for the homepage candle                                 |
| Database, auth, files | Supabase: Postgres with row level security, Google and email sign-in, storage |
| Email                 | Nodemailer over any SMTP account                                              |
| Scheduled jobs        | Vercel Cron                                                                   |
| PDFs, spreadsheets    | pdf-lib, read-excel-file                                                      |
| Tests                 | Vitest, PGlite (in-memory Postgres)                                           |

## Getting started

You need Node.js 20 or newer.

```bash
npm install
cp .env.example .env.local
npm run dev
```

Open http://localhost:3000 for the store and http://localhost:3000/admin for the dashboard.

With the Supabase keys left empty, the site runs on built-in demo data so you can look around. Fill them in to use the
real database.

## Environment variables

All are listed in `.env.example`.

| Variable                                                        | What it is                                                        |
| --------------------------------------------------------------- | ----------------------------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`                                      | Supabase project URL                                              |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`                          | Supabase publishable key (or `NEXT_PUBLIC_SUPABASE_ANON_KEY`)     |
| `NEXT_PUBLIC_SITE_URL`                                          | The store's public address, used in emails and sign-in links      |
| `SUPABASE_SERVICE_ROLE_KEY`                                     | Server only. Used for emails and the daily job                    |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Email account. Gmail: `smtp.gmail.com`, port 465, an app password |
| `CRON_SECRET`                                                   | Any long random string. Protects the daily job                    |

Never give the service role key a `NEXT_PUBLIC_` name.

## Database setup

The full guide, with Google sign-in and email, is in [documents/supabase-setup.md](documents/supabase-setup.md). In
short:

```bash
npx supabase login
npx supabase link --project-ref <project-ref>
npx supabase db push --remote --include-seed
```

The seed loads the catalogue, coupons, settings and email templates, and makes one administrator. Rebuild it with your
own administrator email before pushing:

```bash
OWNER_EMAIL=you@example.com npm run db:seed
```

After the first push, run `npx supabase db push --remote` whenever a new file appears in `supabase/migrations/`.

Then, in the dashboard:

1. **Settings > WhatsApp ordering**: choose the country code and enter the business WhatsApp number. Until a valid
   number is saved (or while ordering is switched off), the order buttons are disabled and customers are told to get in
   touch instead.
2. **Settings > Finance records** (optional): switch on to keep your own revenue and expense records.

## How ordering works

There is no checkout, payment gateway or online payment.

1. **Buy now** (product page) or **Continue with WhatsApp** (cart) opens `https://wa.me/<number>?text=<message>` in a
   new tab or the WhatsApp app. Prices in the message come from the catalogue, not from the browser's saved cart. Large
   carts switch to one line per item so every item still fits.
2. The customer reviews the message and sends it. The cart stays as it was.
3. The owner confirms availability, delivery charges and payment in the chat, then enters the order in **Orders > New
   order**: paste the customer's message to fill in the candles and coupon. Prices come from the catalogue.
4. A coupon the customer added in the cart travels in the message. Nothing is discounted on the website. The database
   checks the code when the order is saved (active, dates, minimum, covered candles, total uses, first-order and
   per-customer rules, matching the customer by any form of their mobile number or email), works out the discount itself
   and takes one use under a lock. Cancelling the order gives the use back; editing an order works the discount out
   again and drops the coupon if the order no longer qualifies.
5. Each click is counted as a **WhatsApp inquiry** (no personal details). An inquiry is never an order or a sale. Sales
   only appear in **Finance** when the owner records them.

Older orders from the retired Easypaisa checkout stay readable in the dashboard. Old `/checkout` and payment links
redirect to the cart or the order tracker.

## Deploying

The site is built for Vercel.

1. Import the repository in Vercel.
2. Add every variable from `.env.example` under **Settings > Environment Variables**. Set `NEXT_PUBLIC_SITE_URL` to the
   live address.
3. In Supabase, add `https://<your domain>/auth/callback` to **Authentication > URL Configuration > Redirect URLs**.

`vercel.json` runs the daily job at 11:00 Pakistan time. It sends review requests and scheduled newsletters.

## Scripts

| Command            | What it does                                       |
| ------------------ | -------------------------------------------------- |
| `npm run dev`      | Start the development server                       |
| `npm run build`    | Production build                                   |
| `npm start`        | Run the production build                           |
| `npm run lint`     | Check the code with ESLint                         |
| `npm run format`   | Format the code with Prettier                      |
| `npm test`         | Run all tests                                      |
| `npm run test:db`  | Run only the database tests                        |
| `npm run db:seed`  | Rebuild `supabase/seed.sql` from the demo data     |
| `npm run db:types` | Generate TypeScript types from the linked database |

The tests cover pricing, storefront pages, WhatsApp messages and links, coupon checks, emails, PDF invoices and every
database rule: WhatsApp inquiries, finance records, the retired checkout staying closed, coupon abuse (reuse,
per-customer limits, phone number tricks, cancelled orders), stock, colours, cancellations and access. Database tests
run the real migrations in an in-memory Postgres, so they need no Supabase project.

## Project structure

```
src/
  app/
    (store)/          Storefront pages: shop, product, cart, account, tracking
    admin/            Dashboard pages
    api/cron/         Daily job for emails
    auth/callback/    Sign-in return
  components/
    store/            Storefront pieces (WhatsApp ordering, order details, cart)
    admin/            Dashboard pieces, grouped by page (order/, discounts/, website/)
    account/          Customer account pieces
    ui/               Shared form controls
  lib/
    actions/          Server actions: auth, store, account, admin/
    email/            Mailer, templates, order emails, scheduled jobs
    supabase/         Clients, config, row mappers
    catalog/          Loads the live catalogue for the storefront
    whatsapp.ts       WhatsApp number checks, click-to-chat links, order messages and message parsing
    coupons.ts        Coupon checks for orders entered in the dashboard
    inquiries.ts      Counts WhatsApp button clicks
    pricing.ts        Totals, delivery fees, coupons
    invoice.ts        PDF invoices and packing slips
  data/               Demo catalogue and default text
  store/              Redux cart and wishlist
  middleware.ts       Session refresh and dashboard protection
supabase/
  migrations/         Tables, security rules, functions, storage
  seed.sql            Starting data (built by scripts/generate-seed.ts)
tests/
  db/                 Database rules against the real migrations
  unit/               Pricing, WhatsApp messages, coupons, emails, invoices
documents/            Setup guide
```

## Code conventions

- TypeScript strict mode, no unused variables. Prettier with a 120-character line.
- No source file goes over 500 lines. Large pages are split into components next to them.
- Shared pieces live in `components/ui` and `components/admin/ui.tsx`.
- Every popup uses `components/store/Modal.tsx`. Pass `bodyClassName` for long content so the title and close button
  stay in view while the body scrolls.
- Every rule that protects money or stock lives in the database (`supabase/migrations`), and the screens repeat it for a
  better experience.
