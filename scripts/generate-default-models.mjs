/**
 * One-time generator for the inclusive default model library.
 *
 * For each of the 5 featured models it generates Look 1 (text-to-image), then
 * derives Looks 2–3 via image EDIT from Look 1 so the person stays identical
 * and only the outfit changes. Outputs optimized WebP files into
 * public/models/<id>-look<n>.webp (shipped as static assets — no expiring
 * storage URLs for app-wide defaults).
 *
 * Usage: node scripts/generate-default-models.mjs [--only <id>] [--quality high]
 * Reads OPENAI_API_KEY from .env.local / env.
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import path from "node:path";
import OpenAI, { toFile } from "openai";
import sharp from "sharp";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const OUT_DIR = path.join(ROOT, "public", "models");

function loadEnvKey() {
  if (process.env.OPENAI_API_KEY) return process.env.OPENAI_API_KEY;
  try {
    const env = readFileSync(path.join(ROOT, ".env.local"), "utf8");
    const line = env.split("\n").find((l) => l.trim().startsWith("OPENAI_API_KEY="));
    if (line) return line.split("=").slice(1).join("=").trim().replace(/^['"]|['"]$/g, "");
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
  "Full body visible head to toe, standing, facing the camera, consistent centered framing with even margins, realistic professional fashion photography, sharp focus. Avoid: text, watermark, logo, props, busy background, distorted anatomy, extra limbs, cartoon, illustration.";

async function generateModel(client, model, quality) {
  const files = [];
  // Look 1 — establish the identity.
  const p1 = `Professional fashion model photo of ${model.identity}, ${model.looks[0]}. ${model.base}. ${FRAME}`;
  console.log(`[${model.id}] look 1 (generate)…`);
  const r1 = await client.images.generate({
    model: "gpt-image-1",
    prompt: p1,
    size: "1024x1536",
    quality,
    n: 1,
  });
  const look1 = Buffer.from(r1.data[0].b64_json, "base64");
  files.push(look1);

  // Looks 2–3 — EDIT from look 1 so it is unmistakably the same person.
  for (let i = 1; i < model.looks.length; i++) {
    console.log(`[${model.id}] look ${i + 1} (edit from look 1)…`);
    const prompt = `Keep this exact same person — identical face, skin tone, hair, and body — and the same framing, pose style, lighting and background mood. Change ONLY the outfit: now ${model.looks[i]}. ${model.base}. ${FRAME}`;
    const r = await client.images.edit({
      model: "gpt-image-1",
      image: await toFile(look1, "look1.png", { type: "image/png" }),
      prompt,
      size: "1024x1536",
      quality,
      n: 1,
    });
    files.push(Buffer.from(r.data[0].b64_json, "base64"));
  }

  // Optimize → public/models/<id>-look<n>.webp (~768px wide keeps cards crisp).
  for (let i = 0; i < files.length; i++) {
    const out = path.join(OUT_DIR, `${model.id}-look${i + 1}.webp`);
    const webp = await sharp(files[i]).resize(768, 1152, { fit: "cover" }).webp({ quality: 82 }).toBuffer();
    writeFileSync(out, webp);
    console.log(`[${model.id}] wrote ${path.relative(ROOT, out)} (${Math.round(webp.length / 1024)} KB)`);
  }
}

async function main() {
  const apiKey = loadEnvKey();
  if (!apiKey) {
    console.error("OPENAI_API_KEY not found in env or .env.local — aborting (no fake output).");
    process.exit(1);
  }
  const only = process.argv.includes("--only")
    ? process.argv[process.argv.indexOf("--only") + 1]
    : null;
  const quality = process.argv.includes("--quality")
    ? process.argv[process.argv.indexOf("--quality") + 1]
    : "medium";
  mkdirSync(OUT_DIR, { recursive: true });
  const client = new OpenAI({ apiKey });
  for (const model of CAST) {
    if (only && model.id !== only) continue;
    const done = [1, 2, 3].every((n) =>
      existsSync(path.join(OUT_DIR, `${model.id}-look${n}.webp`))
    );
    if (done && !process.argv.includes("--force")) {
      console.log(`[${model.id}] already generated — skipping (use --force to redo)`);
      continue;
    }
    await generateModel(client, model, quality);
  }
  console.log("Casting board complete.");
}

main().catch((error) => {
  console.error("Generation failed:", error?.message || error);
  process.exit(1);
});
