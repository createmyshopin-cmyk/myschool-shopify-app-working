# TADA Customizer

A Shopify app that recreates the [tada.kids](https://tada.kids) product-page personalisation flow: customers upload a photo, pick a theme, fill in details, see a live preview, and add to cart with everything attached as line item properties.

## Stack

- **React Router 7** (the Shopify app template) — _not_ Remix.
- **Polaris web components** + **App Bridge** for the embedded admin.
- **Prisma + Neon** (serverless Postgres) with split runtime/migration URLs.
- **Theme App Extension** for the storefront (vanilla JS, Liquid, CSS — no framework).
- **Shopify Files API** for photo storage (no S3/R2).
- **App Proxy** so the storefront calls the backend Shopify-signed and same-origin: `/apps/customizer/*` → `/proxy/*`.

> **Note on imports.** This template uses React Router 7. Imports come from `react-router`, `@react-router/node`, `@shopify/shopify-app-react-router/server`, and `@shopify/shopify-app-react-router/react`. Do **not** use any `@remix-run/*` import — it will compile but is wrong for this template. There is an outer `tada-customizer/` folder containing an earlier Remix draft of these files; treat it as reference only and do not copy from it.

## Setup

1. **Install dependencies** (already done if you ran the CLI scaffold):
   ```bash
   npm install
   ```
2. **Create a Neon project** at https://neon.tech and copy both connection strings (one with `-pooler` in the host, one without).
3. **Create `.env`** by copying `.env.example` and filling in:
   - `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET`, `SCOPES`, `SHOPIFY_APP_URL` (the CLI will write these on first `npm run dev`).
   - `DATABASE_URL` — pooled (`-pooler`) endpoint, used at runtime.
   - `DIRECT_URL` — direct endpoint (no `-pooler`), used by Prisma migrations.
4. **Generate the client + run the initial migration:**
   ```bash
   npx prisma generate
   npx prisma migrate dev --name init
   ```
5. **Start the dev server:**
   ```bash
   npm run dev
   ```
6. In your dev store theme editor, add the **Photo Personaliser** section to your product template. In `/app/settings`, replace the placeholder theme artwork URLs with real images.

## Routes

| URL                          | What                                     |
|------------------------------|------------------------------------------|
| `/app`                       | Onboarding checklist                     |
| `/app/settings`              | Themes + flow config                     |
| `/app/orders`                | List of customer submissions (also reconciles orderId on load) |
| `/proxy/config` (GET)        | Storefront config (signed)               |
| `/proxy/submit` (POST)       | Storefront submit (signed, multipart)    |
| `/webhooks/app/uninstalled`  | Cleans up sessions                       |

## Order linking

When a customer submits, we mint a `cuid` token and stuff it into the cart line item as the hidden `_token` property. The link from `Personalisation.orderId` to a Shopify order is established two ways:

- **Today (no extra approvals needed):** when the merchant opens `/app/orders`, the page calls `reconcileRecentOrders` which queries the last 100 orders updated in the past 7 days via the Admin API, scans their `customAttributes` for `_token`, and stamps the matching Personalisation rows. We do this instead of subscribing to `orders/create` because that webhook payload is classified by Shopify as protected customer data and requires a Partner Dashboard approval toggle.
- **Phase 2 (after the merchant flips the protected-data toggle):** re-add the `orders/create` subscription block in `shopify.app.toml` and the matching webhook handler at `app/routes/webhooks.orders.create.tsx` so stamping happens in real time. The DB schema already supports it.

## Extension points

- `app/lib/shopifyFiles.server.ts` — photo upload helper (stagedUploads → POST → fileCreate → poll).
- `app/lib/defaults.server.ts` — default themes + flow flags.
- `app/routes/proxy.config.tsx` and `app/routes/proxy.submit.tsx` — App Proxy endpoints.
- `extensions/customizer/` — theme app extension (block + assets).

## Phase 2 candidates (not built)

- AI auto-cartoonising of the uploaded photo. Today the raw upload is stored.
- Pixel-perfect per-theme preview coordinates. Today every theme uses a generic photo-on-the-left + name layout.
- Per-theme image cropping UI.
- Billing / subscription gating.
- Multi-language storefront copy.
- Analytics / merchant insights.
