# Wardrobe AI Studio

Build an AI wardrobe: upload clothing, generate a realistic **2D outfit preview**
with Tripo, turn a chosen look into a **3D model**, and manage a virtual closet.
Built with Next.js (App Router) + Supabase + Tripo.

---

## Product flow

1. Visit the site → register, sign in, or continue as guest.
2. Upload / select clothing across categories (Top, Bottom, Shoes, Layer, Accessories).
3. Generate a **2D outfit preview** (one button) from all selected images + style notes.
4. Send a completed 2D look to the 3D page and **generate a 3D model**.
5. Keep using the app while 3D processes; get notified when it's ready.
6. View / rotate / download / share completed models.

---

## Local setup

```bash
npm install
cp .env.example .env.local   # fill in the values you have
npm run dev                  # http://localhost:3000
npm run build                # production build (run before deploying)
```

### Required environment variables

| Variable | Required | Purpose |
|---|---|---|
| `TRIPO_SECRET_KEY` | **Yes** (for generation) | Tripo OpenAPI key (`tsk_…`). Powers 2D + 3D. (`TRIPO_API_KEY` works as a legacy fallback.) |
| `TRIPO_CLIENT_ID` | Optional | Tripo client id (OAuth/realtime only; REST uses the secret key). |
| `NEXT_PUBLIC_SUPABASE_URL` | Yes (for accounts) | Supabase project URL. |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Yes (for accounts) | Supabase anon/publishable key. |
| `NEXT_PUBLIC_SITE_URL` | Recommended | Absolute origin for share/OG links (Vercel sets `VERCEL_URL` automatically). |
| `OPENAI_API_KEY`, `OPENAI_STYLIST_MODEL` | Optional | Stylist helper endpoint. |
| `TRIPO_IMAGE_MODEL` | Optional | Override 2D model (capped at 10 credits; see `lib/tripo-2d-config.ts`). |
| `TRIPO_2D_ASPECT_RATIO` | Optional | Main 2D aspect ratio, default `3:4`. |
| `NEXT_PUBLIC_ENABLE_DEV_PRO_TOGGLE` | Optional (dev) | Shows a dev-only "Enable Pro" button. Never works in production. |
| `NEXT_PUBLIC_STRIPE_ENABLED` | Optional | `true` only after Stripe is connected. Default `false`. |
| `NEXT_PUBLIC_APP_URL`, `STRIPE_*` | Future | Placeholders for connecting Stripe later (not required now). |

The app runs without keys (guest mode + local closet), but generation needs `TRIPO_SECRET_KEY`
and accounts need Supabase.

---

## Tripo setup (2D + 3D)

1. Create an account at [platform.tripo3d.ai](https://platform.tripo3d.ai) and generate an
   **OpenAPI key** (starts with `tsk_`). Put it in `TRIPO_SECRET_KEY` (and optionally
   `TRIPO_CLIENT_ID`). `TRIPO_API_KEY` is still accepted as a legacy fallback.
2. Add **API credits** (separate from website credits).
3. 2D model selection / credit cap / aspect ratio live in **`lib/tripo-2d-config.ts`**.
   Default: "Nano Banana" (`gemini_2.5_flash_image_preview`, ~3 credits, 3:4, 1 image).
   The config rejects any model over 10 credits or OpenAI-backed.

**Multi-image + text:** all selected category images are uploaded to Tripo and referenced
individually (Gemini supports ~10 references). If a model's cap is exceeded (or
`TRIPO_USE_COMPOSITE=1`), a single labeled composite reference sheet is built server-side.
Browser `blob:` URLs are never sent. The prompt names each category and includes style notes
+ (only when provided) model preferences.

---

## Supabase setup (accounts, persistence — source of truth for logged-in users)

Auth + persistence use Supabase. Create a project, add the URL + publishable key, then create
these tables (and a public `clothing` Storage bucket):

- **`profile`** — `id`, `user_id`, `email`, `gender`, `ethnicity`, `height`, `weight`,
  `is_premium` (bool), `updated_at`. Stores model preferences + plan flag.
- **`clothing_items`** — `id`, `user_id`, `email`, `name`, `category`, `image_url`,
  `storage_path`, `created_at`. The closet.
- **`generation_events`** — `id`, `user_id`, `user_email`, `generation_type`, `generated_at`.
  Server-side usage counting for limits.
- **Storage bucket `clothing`** — uploaded garment images.

Enable **Row Level Security** so each user only reads/writes their own rows
(`auth.uid() = user_id`). Until Supabase is configured, the app gracefully falls back to
local guest mode + IndexedDB.

> **TODO (you):** create the tables/bucket/RLS above and set the two `NEXT_PUBLIC_SUPABASE_*`
> vars. `is_premium` is the plan flag a future Stripe webhook will flip.

---

## Plans & billing (premium-ready, payments NOT live yet)

- Free: 3 × 2D/day, 1 × 3D/week, 3 uploads/category/day, temporary closet (24h reset).
- Pro: unlimited 2D, 3 × 3D/day, permanent closet (≤ 300 MB), reuse items, 3D-print export.
- Upgrade modal shows **$4.99/week** and **$17.99/month** (monthly = best value).
- Clicking upgrade shows **"Payments are not connected yet."** — it never fakes Pro.
- **Test Pro locally:** set `NEXT_PUBLIC_ENABLE_DEV_PRO_TOGGLE=true` in `.env.local`, then
  use the **Dev: Enable Pro** button in Settings → Billing. This is disabled in production.
- **Connect Stripe later:** fill `STRIPE_*` + `NEXT_PUBLIC_APP_URL`, add an `/api/checkout`
  route + webhook (TODOs in `lib/billing.ts`), then set `NEXT_PUBLIC_STRIPE_ENABLED=true`.

---

## Deploy on Vercel

1. Push this repo to GitHub.
2. In Vercel: **New Project → import the repo**.
3. Add the environment variables above in **Project → Settings → Environment Variables**
   (at minimum `TRIPO_SECRET_KEY`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`,
   `NEXT_PUBLIC_SITE_URL`).
4. Deploy. Vercel runs `npm run build`. API routes (`/api/try-on`, `/api/generate-3d`,
   `/api/og`) run as serverless functions.

> ⚠️ **Tripo 3D timeout on Vercel Hobby — action needed before 3D works in production.**
> 2D generation is fast and works on any plan. But Tripo **image-to-3D**
> (`/api/generate-3d`) takes ~1–3 minutes and the route sets `export const maxDuration = 300`.
> **Vercel Hobby caps serverless functions at 60s**, so 3D will time out there. To run 3D in
> production, do **one** of:
> - **Upgrade to Vercel Pro** (allows up to 300s), or
> - **Refactor 3D to an async/background job:** have `/api/generate-3d` create the Tripo task
>   and return its `task_id` immediately, then poll for completion from the client (a small
>   `/api/generate-3d/status?taskId=…` route, or poll Tripo directly) until the model URL is
>   ready. See the `TODO(3d-timeout)` note in `app/api/generate-3d/route.ts`.

---

## Known limitations

- **Closet storage:** logged-in users persist to Supabase; guests use **IndexedDB** (per
  browser, not shared across devices). Move guests to a backend later if needed.
- **Serverless filesystem:** don't assume uploaded files live on local disk in production —
  garment images go to Supabase Storage / base64, not the Vercel filesystem.
- **Payments are not live.** Pro is activated only via the dev override or, later, a real
  Stripe subscription.
- **3D generation timeout:** Tripo image-to-3D needs up to ~3 min. Works locally and on
  **Vercel Pro** (300s) but **times out on Vercel Hobby (60s)** — see the ⚠️ note in
  *Deploy on Vercel*. Fix by upgrading to Pro or refactoring `/api/generate-3d` to async
  polling (`TODO(3d-timeout)` in that file).
- **3D print export** is Pro-gated and only offered when Tripo returns a real printable file.
