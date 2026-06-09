# Wardrobe AI Studio

Build an AI wardrobe: upload clothing, generate a **2D AI Outfit Preview** with
**FASHN** (Product-to-Model), turn a chosen look into a **3D model** with Tripo,
and manage a virtual closet. Built with Next.js (App Router) + Supabase + FASHN + Tripo.

> **2D = FASHN Product-to-Model.** FASHN's product-to-model API takes **one
> `product_image`** + a prompt (verified live: it rejects multi-image fields like
> `product_images` and `mode`). To still use **two** selected garments, the app
> composites them into **one labeled product board** (auto-picked, overridable in the
> Direct References card); any 3rd+ item + your style notes + model details go into one
> structured prompt. The board/image is upscaled (short side ≥512) and hosted in
> Supabase (private `wardrobe-clothing` bucket — auto-created if missing; object keys
> `guest|users/<id>/product-boards/<uuid>.png`) so FASHN gets a real https URL — see
> `.env.example` (`FASHN_API_KEY`). **3D = Tripo image-to-3D.** (PiAPI Kling remains an
> experimental fallback at `/api/try-on`.)

---

## Product flow

1. Visit the site → register, sign in, or continue as guest.
2. Upload / select clothing across categories (Top, Bottom, Shoes, Layer, Accessories).
3. Generate a **2D virtual try-on preview** (one button): PiAPI Kling applies the
   selected Top + Bottom onto a base model photo (inputs auto-upscaled to ≥512px).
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
- **Storage bucket `clothing`** (public) — uploaded garment images.
- **Storage bucket `wardrobe-3d-models`** (**private**) — durable copies of completed 3D
  models (see "Durable 3D model storage" below).
- **Storage bucket `wardrobe-clothing`** (**private**, auto-created on first 2D generation) —
  2D try-on inputs + composited FASHN product boards (object keys
  `guest|users/<id>/product-boards/<uuid>.png` and `…/tryon-inputs/<category>/<uuid>.jpg`).
  Override the name with `SUPABASE_TRYON_BUCKET`.

Enable **Row Level Security** so each user only reads/writes their own rows
(`auth.uid() = user_id`). Until Supabase is configured, the app gracefully falls back to
local guest mode + IndexedDB.

> **TODO (you):** create the tables/bucket/RLS above and set the two `NEXT_PUBLIC_SUPABASE_*`
> vars. `is_premium` is the plan flag a future Stripe webhook will flip.

### Durable 3D model storage (Tripo URLs expire)

Tripo serves completed models from **signed URLs that expire after ~24h** (and send no CORS
headers). To keep models loading long-term, the app copies each completed GLB into a **private**
Supabase Storage bucket the instant the job completes:

1. Create a **private** bucket named **`wardrobe-3d-models`** (Storage → New bucket → leave
   "Public" unchecked).
2. Set **`SUPABASE_SERVICE_ROLE_KEY`** (Project Settings → API → `service_role`) — **server-side
   only**, never `NEXT_PUBLIC_`, never committed.
3. On completion, `POST /api/3d/jobs/store` downloads the Tripo GLB server-side and uploads it to
   `userId/jobId/model.glb` (or `guest/guestId/jobId/model.glb`). The job records
   `durableModelBucket`, `durableModelPath`, and `durableModelStatus`.
4. The viewer asks `GET /api/3d/jobs/model-url`, which mints a **fresh signed URL** for the
   durable copy (falling back to the temporary Tripo URL). All model bytes stream through the
   same-origin `/api/3d/model` proxy, so the browser viewer never hits CORS.

> **File-size limit:** a bucket's max file size can't exceed your project's global Storage limit
> (Dashboard → Storage → Settings). The default (~50 MB) fits typical models; raise both if your
> GLBs are larger. (The bucket can also be created programmatically with the service-role key.)

If durable storage isn't configured, or an upload fails, the app **does not fail the
generation** — it keeps the temporary Tripo link and shows a **"Save model permanently"** retry.
The service-role key is used only in server routes; it is never sent to the browser or logged.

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
4. Deploy. Vercel runs `npm run build`. API routes (`/api/try-on`, `/api/3d/jobs/start`,
   `/api/3d/jobs/[taskId]/status`, `/api/og`) run as serverless functions and all return
   quickly — **no long-running route, so Vercel Hobby works** (no Pro plan required for 3D).

### How 3D generation works (async polling)

Tripo image-to-3D takes ~1–3 minutes, so the app never holds a request open that long:

1. **`POST /api/3d/jobs/start`** uploads the selected 2D image, creates the Tripo
   `image_to_model` task, and returns its `tripoTaskId` immediately (a few seconds).
2. The 3D Studio adds the job as **generating** and persists it (localStorage + IndexedDB).
3. The client polls **`GET /api/3d/jobs/[taskId]/status`** every ~6s. That route does a single
   fast Tripo status read and normalizes it to `queued` / `generating` / `texturing` /
   `completed` / `failed`. Polling stops on completion/failure and resumes after a refresh.
4. On completion it saves the model URL, shows a **"Your 3D model is ready."** toast, and the
   model opens in the viewer.

Because both routes return in well under a second, **Vercel Hobby's 60s function cap is never
hit** — the long reconstruction happens on Tripo's side and is observed via polling.

---

## Known limitations

- **Closet storage:** logged-in users persist to Supabase; guests use **IndexedDB** (per
  browser, not shared across devices). Move guests to a backend later if needed.
- **Serverless filesystem:** don't assume uploaded files live on local disk in production —
  garment images go to Supabase Storage / base64, not the Vercel filesystem.
- **Payments are not live.** Pro is activated only via the dev override or, later, a real
  Stripe subscription.
- **3D generation is async.** Tripo image-to-3D still takes ~1–3 min, but the app starts the
  job and polls a lightweight status endpoint, so it works on **Vercel Hobby** (no long
  request, no Pro plan needed). Jobs are persisted client-side (localStorage + IndexedDB) and
  resume after refresh; moving the job store to Supabase later is a drop-in (the status logic
  in `lib/tripo-3d.ts` is reused).
- **3D model durability.** Completed models are copied to the private `wardrobe-3d-models`
  Supabase bucket on completion so they outlive Tripo's ~24h signed link (see *Durable 3D model
  storage*). If that bucket / `SUPABASE_SERVICE_ROLE_KEY` isn't set up, the app falls back to the
  temporary Tripo link and offers a "Save model permanently" retry.
- **3D print export** is Pro-gated and only offered when Tripo returns a real printable file.
