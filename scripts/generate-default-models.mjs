/**
 * One-time generator for the inclusive default model library — via TRIPO.
 *
 * Uses Tripo's `generate_image` task (default model: Nano Banana 2 /
 * gemini_3.1_flash_image_preview — Tripo-native billing, never an OpenAI
 * backend). For each of the 5 featured models it generates Look 1
 * (text-to-image), then derives Looks 2–3 as image-to-image edits referencing
 * Look 1 so the person stays identical and only the outfit changes. Outputs
 * optimized WebP files into public/models/<id>-look<n>.webp (shipped as
 * static assets — no expiring storage URLs for app-wide defaults).
 *
 * Usage: node scripts/generate-default-models.mjs [--only <id>] [--force]
 * Reads TRIPO_SECRET_KEY (or legacy TRIPO_API_KEY) from .env.local / env.
 * Cost: ~15 tasks x ~6 Tripo credits.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const OUT_DIR = path.join(ROOT, "public", "models");
const BASE_URL = "https://api.tripo3d.ai/v2/openapi";
const MODEL_VERSION =
  process.env.TRIPO_CASTING_IMAGE_MODEL?.trim() || "gemini_3.1_flash_image_preview";

function loadEnvKey() {
  for (const name of ["TRIPO_SECRET_KEY", "TRIPO_API_KEY"]) {
    if (process.env[name]) return process.env[name];
  }
  try {
    const env = readFileSync(path.join(ROOT, ".env.local"), "utf8");
    for (const name of ["TRIPO_SECRET_KEY", "TRIPO_API_KEY"]) {
      const line = env.split("\n").find((l) => l.trim().startsWith(`${name}=`));
      if (line) return line.split("=").slice(1).join("=").trim().replace(/^['"]|['"]$/g, "");
    }
  } catch {}
  return "";
}

// The casting board: 5 distinct people. Identity lines describe each model
// respectfully and specifically so the set is genuinely diverse — different
// skin tones, facial structures, hair textures and styles — while every look
// stays premium and true to its style category.
const CAST = [
  {
    id: "default-classic",
    identity:
      "an elegant Black woman in her late 20s with deep, rich brown skin, high cheekbones, and natural coily hair styled in a sleek low bun",
    base: "classic refined luxury studio portrait, soft neutral seamless background, calm sophisticated expression, timeless minimal styling",
    looks: [
      "wearing an elegant camel wool coat over a white top with tailored cream trousers",
      "wearing a sharp navy blazer over fine knitwear with straight-leg charcoal pants",
      "wearing a black turtleneck under a long ivory coat with minimal leather loafers",
    ],
  },
  {
    id: "default-streetwear",
    identity:
      "a young East Asian woman in her early 20s with light golden skin, soft rounded features, and a choppy collarbone-length black bob with wispy bangs",
    base: "urban streetwear editorial, relaxed confident street-style pose, soft daylight city backdrop, youthful layered energy",
    looks: [
      "wearing an oversized grey hoodie with wide olive cargo pants and chunky white sneakers",
      "wearing an open denim jacket over a graphic tee with baggy light-wash jeans",
      "wearing a black bomber jacket with washed wide pants and chunky retro sneakers",
    ],
  },
  {
    id: "default-runway",
    identity:
      "a striking South Asian man in his mid 20s with warm brown skin, angular jawline, defined brows, and thick jet-black hair swept back",
    base: "high-fashion runway editorial, dramatic studio lighting, sharp sculptural silhouette, bold confident expression, fashion-week energy",
    looks: [
      "wearing a structured black blazer with sharply tailored dark trousers",
      "wearing a statement long charcoal trench over a monochrome black base layer",
      "wearing an avant-garde layered look with asymmetric draped tailoring in deep tones",
    ],
  },
  {
    id: "default-everyday",
    identity:
      "a friendly Latino man in his early 30s with warm tan skin, an easy genuine smile, and short dark curly hair with a neat fade",
    base: "natural daylight lifestyle photo, approachable relaxed stance, realistic everyday setting with soft warm light",
    looks: [
      "wearing medium-wash jeans with a simple white tee and clean white sneakers",
      "wearing a sand crewneck sweatshirt with casual chinos and a light open jacket",
      "wearing a soft grey hoodie with relaxed dark denim and everyday sneakers",
    ],
  },
  {
    id: "default-athletic",
    identity:
      "an athletic Middle Eastern woman in her mid 20s with olive skin, strong defined features, and long dark curly hair tied in a high ponytail",
    base: "clean modern activewear campaign, bright performance lighting, energetic confident athletic stance, healthy sporty feel",
    looks: [
      "wearing a fitted deep-teal performance top with tapered black joggers and trainers",
      "wearing a lightweight training jacket with black athletic shorts and running shoes",
      "wearing a slate quarter-zip with fitted athletic pants and performance trainers",
    ],
  },
];

const FRAME =
  "Full body visible head to toe, standing, facing the camera, consistent centered framing with even margins, realistic professional fashion photography, sharp focus.";

// Tripo caps negative_prompt at 255 chars.
const NEGATIVE =
  "text, watermark, logo, props, busy background, distorted anatomy, extra limbs, cropped body, cartoon, illustration, blurry, multiple people";

/** fetch with retries — a single transient "fetch failed" must not abort a
    multi-credit run (paid tasks keep running server-side regardless). */
async function fetchWithRetry(url, init, attempts = 3) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await fetch(url, init);
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
  throw lastError;
}

async function tripo(pathname, key, init = {}) {
  const response = await fetchWithRetry(`${BASE_URL}${pathname}`, {
    ...init,
    headers: { Authorization: `Bearer ${key}`, ...(init.headers || {}) },
  });
  const text = await response.text();
  let body;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { raw: text };
  }
  if (!response.ok || (body.code !== undefined && body.code !== 0)) {
    const msg = body.message || body.suggestion || JSON.stringify(body).slice(0, 300);
    throw new Error(`Tripo ${pathname} failed (${response.status}): ${msg}`);
  }
  return body;
}

async function createImageTask(key, payload) {
  const body = await tripo("/task", key, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!body.data?.task_id) throw new Error("Tripo did not return a task id.");
  return body.data.task_id;
}

async function pollImageTask(key, taskId, label) {
  const start = Date.now();
  while (Date.now() - start < 180000) {
    await new Promise((r) => setTimeout(r, 3000));
    let body;
    try {
      body = await tripo(`/task/${taskId}`, key);
    } catch (error) {
      // Poll hiccups are retried by the loop itself — the task keeps running.
      process.stdout.write(`  [${label}] poll retry (${String(error.message).slice(0, 60)})\r`);
      continue;
    }
    const data = body.data || {};
    const status = (data.status || "unknown").toLowerCase();
    const url = data.output?.generated_image || data.output?.rendered_image;
    process.stdout.write(`  [${label}] status=${status} progress=${data.progress ?? 0}   \r`);
    if (url && ["success", "succeeded", "completed"].includes(status)) {
      process.stdout.write("\n");
      return url;
    }
    if (["failed", "banned", "expired", "cancelled", "canceled"].includes(status)) {
      throw new Error(`Tripo ${label} ${status} (code ${data.error_code ?? "?"})`);
    }
  }
  throw new Error(`Tripo ${label} timed out.`);
}

async function download(url, label) {
  // Retry the WHOLE read — the body stream can die ("terminated") after a
  // successful fetch, and the result URL stays valid for a re-download.
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Could not download ${label}: ${response.status}`);
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      lastError = error;
      if (attempt < 3) await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
  throw lastError;
}

/** Optimize + write one look immediately — a later failure never throws away
    earlier paid results. */
async function writeLook(modelId, lookNumber, buffer) {
  const out = path.join(OUT_DIR, `${modelId}-look${lookNumber}.webp`);
  const webp = await sharp(buffer)
    .resize(768, 1152, { fit: "cover" })
    .webp({ quality: 82 })
    .toBuffer();
  writeFileSync(out, webp);
  console.log(`[${modelId}] wrote ${path.relative(ROOT, out)} (${Math.round(webp.length / 1024)} KB)`);
}

async function uploadReference(key, buffer, label) {
  const formData = new FormData();
  formData.append("file", new Blob([new Uint8Array(buffer)], { type: "image/png" }), `${label}.png`);
  const body = await tripo("/upload", key, { method: "POST", body: formData });
  const token = body.data?.image_token || body.data?.file_token;
  if (!token) throw new Error(`Tripo upload returned no token for ${label}.`);
  return { type: "png", file_token: token };
}

async function generateModel(key, model, force) {
  // Look 1 — establish the identity (text-to-image). Looks 2–3 always edit
  // from look 1, so look 1 is regenerated only when missing or --force.
  const look1Path = path.join(OUT_DIR, `${model.id}-look1.webp`);
  let look1;
  if (!force && existsSync(look1Path)) {
    console.log(`[${model.id}] look 1 exists — reusing as identity reference`);
    look1 = readFileSync(look1Path);
  } else {
    const p1 = `Professional fashion model photo of ${model.identity}, ${model.looks[0]}. ${model.base}. ${FRAME}`;
    console.log(`[${model.id}] look 1 (generate, ${MODEL_VERSION})…`);
    const task1 = await createImageTask(key, {
      type: "generate_image",
      model_version: MODEL_VERSION,
      prompt: p1.slice(0, 1024),
      negative_prompt: NEGATIVE.slice(0, 255),
    });
    look1 = await download(await pollImageTask(key, task1, `${model.id} look1`), "look 1");
    await writeLook(model.id, 1, look1);
  }

  // Looks 2–3 — image-to-image EDIT referencing look 1 so it is unmistakably
  // the same person; only the outfit changes. Each look writes immediately and
  // is skipped on re-runs once its file exists.
  let reference = null;
  for (let i = 1; i < model.looks.length; i++) {
    const lookPath = path.join(OUT_DIR, `${model.id}-look${i + 1}.webp`);
    if (!force && existsSync(lookPath)) {
      console.log(`[${model.id}] look ${i + 1} exists — skipping`);
      continue;
    }
    if (!reference) {
      reference = await uploadReference(
        key,
        await sharp(look1).png().toBuffer(),
        `${model.id}-ref`
      );
    }
    const prompt =
      `Keep this exact same person — identical face, skin tone, hair, and body — and the same framing, pose style, lighting and background mood. ` +
      `Change ONLY the outfit: now ${model.looks[i]}. ${model.base}. ${FRAME}`;
    console.log(`[${model.id}] look ${i + 1} (edit from look 1)…`);
    const taskN = await createImageTask(key, {
      type: "generate_image",
      model_version: MODEL_VERSION,
      prompt: prompt.slice(0, 1024),
      negative_prompt: NEGATIVE.slice(0, 255),
      file: reference,
    });
    const bytes = await download(
      await pollImageTask(key, taskN, `${model.id} look${i + 1}`),
      `look ${i + 1}`
    );
    await writeLook(model.id, i + 1, bytes);
  }
}

async function main() {
  const apiKey = loadEnvKey();
  if (!apiKey) {
    console.error(
      "TRIPO_SECRET_KEY (or TRIPO_API_KEY) not found in env or .env.local — aborting (no fake output)."
    );
    process.exit(1);
  }
  const only = process.argv.includes("--only")
    ? process.argv[process.argv.indexOf("--only") + 1]
    : null;
  mkdirSync(OUT_DIR, { recursive: true });

  // Surface the credit balance up front so an insufficient-credit failure is
  // obvious before burning any tasks.
  try {
    const balance = await tripo("/user/balance", apiKey);
    console.log(
      `Tripo API credits: balance=${balance.data?.balance ?? "?"} frozen=${balance.data?.frozen ?? "?"}`
    );
  } catch (error) {
    console.warn("Could not read Tripo balance:", error.message);
  }

  const force = process.argv.includes("--force");
  for (const model of CAST) {
    if (only && model.id !== only) continue;
    const done = [1, 2, 3].every((n) =>
      existsSync(path.join(OUT_DIR, `${model.id}-look${n}.webp`))
    );
    if (done && !force) {
      console.log(`[${model.id}] already generated — skipping (use --force to redo)`);
      continue;
    }
    await generateModel(apiKey, model, force);
  }
  console.log("Casting board complete.");
}

main().catch((error) => {
  console.error("Generation failed:", error?.message || error);
  process.exit(1);
});
