#!/usr/bin/env node
/**
 * Tripo billing & integration diagnostic.
 *
 * Run from the project root ON YOUR MACHINE (it needs network access to Tripo):
 *
 *   node scripts/tripo-diagnose.mjs            # config + balance check (free)
 *   node scripts/tripo-diagnose.mjs --generate # also runs ONE live image gen (~5 credits)
 *
 * It reads TRIPO_API_KEY / TRIPO_IMAGE_MODEL from .env.local (or the environment),
 * never prints the full secret, and explains exactly what is wrong.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const BASE_URL = "https://api.tripo3d.ai/v2/openapi";
const DEFAULT_MODEL = "gemini_2.5_flash_image_preview";
const OPENAI_BACKED = new Set(["gpt_4o", "gpt_image_1.5", "gpt_image_2"]);

function loadEnv() {
  const env = { ...process.env };
  for (const file of [".env.local", ".env"]) {
    try {
      const text = readFileSync(resolve(process.cwd(), file), "utf8");
      for (const line of text.split("\n")) {
        const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
        if (m && env[m[1]] === undefined) {
          env[m[1]] = m[2].replace(/^["']|["']$/g, "");
        }
      }
    } catch {
      /* file optional */
    }
  }
  return env;
}

function fingerprint(key) {
  if (!key) return "(missing)";
  return `${key.slice(0, 4)}...${key.slice(-4)} (len ${key.length})`;
}

async function tripo(path, key, init = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${key}`, ...(init.headers || {}) },
  });
  const text = await res.text();
  let body;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = text;
  }
  return { status: res.status, ok: res.ok, body, traceId: res.headers.get("X-Tripo-Trace-ID") };
}

async function main() {
  const env = loadEnv();
  const key = env.TRIPO_SECRET_KEY || env.TRIPO_API_KEY;
  const model = (env.TRIPO_IMAGE_MODEL || DEFAULT_MODEL).trim();
  const doGenerate = process.argv.includes("--generate");

  console.log("=== Tripo diagnostic ===");
  console.log("Key fingerprint :", fingerprint(key));
  console.log("Key format ok   :", Boolean(key && key.startsWith("tsk_")));
  console.log("Image model     :", model, OPENAI_BACKED.has(model) ? "(OpenAI-backed!)" : "(Tripo-native)");
  console.log("");

  if (!key || key.includes("your_tripo") || key.includes("your_secret")) {
    console.error("✗ TRIPO_SECRET_KEY is missing/placeholder. Add it to .env.local.");
    process.exit(1);
  }
  if (OPENAI_BACKED.has(model)) {
    console.warn(
      `⚠  "${model}" routes to OpenAI's gpt-image backend and can return "Billing hard limit has been reached"`,
      `even when your Tripo wallet has credits. Set TRIPO_IMAGE_MODEL=${DEFAULT_MODEL} in .env.local.`
    );
    console.log("");
  }

  // 1) Balance
  const balance = await tripo("/user/balance", key);
  console.log("--- /user/balance ---");
  console.log("HTTP", balance.status, JSON.stringify(balance.body));
  if (balance.ok && balance.body?.data) {
    const d = balance.body.data;
    console.log(`Tripo API credits: balance=${d.balance ?? "?"} frozen=${d.frozen ?? "?"}`);
  } else if (balance.status === 401 || balance.status === 403) {
    console.error("✗ Auth failed — wrong key or wrong workspace. This key cannot call the API.");
    process.exit(1);
  }
  console.log("");

  if (!doGenerate) {
    console.log("Run with --generate to perform ONE live image generation (~5 credits).");
    return;
  }

  // 2) Live generation
  console.log("--- live generate_image ---");
  const create = await tripo("/task", key, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      type: "generate_image",
      model_version: model,
      prompt:
        "Full-body realistic 2D fashion model, neutral studio background, plain white t-shirt, blue jeans, white sneakers, head to toe visible.",
      negative_prompt: "cropped, flat lay, watermark, text",
    }),
  });
  console.log("create HTTP", create.status, JSON.stringify(create.body));

  if (!create.ok || create.body?.code !== 0) {
    const msg = JSON.stringify(create.body).toLowerCase();
    if (msg.includes("billing hard limit") || msg.includes("hard limit")) {
      console.error(
        `\n✗ Confirmed: the "${model}" path hit an OpenAI billing hard limit.`,
        `Switch TRIPO_IMAGE_MODEL to ${DEFAULT_MODEL} (Tripo-native) and re-run.`
      );
    } else if (msg.includes("insufficient") && msg.includes("credit")) {
      console.error("\n✗ Tripo API credit balance exhausted. Top up API credits at platform.tripo3d.ai.");
    }
    process.exit(1);
  }

  const taskId = create.body.data.task_id;
  console.log("task_id:", taskId, "— polling...");

  const start = Date.now();
  while (Date.now() - start < 170000) {
    await new Promise((r) => setTimeout(r, 2500));
    const t = await tripo(`/task/${taskId}`, key);
    const data = t.body?.data || {};
    const status = (data.status || "unknown").toLowerCase();
    const url = data.output?.generated_image || data.output?.rendered_image;
    process.stdout.write(`  status=${status} progress=${data.progress ?? 0}\r`);
    if (url && ["success", "succeeded", "completed"].includes(status)) {
      console.log(`\n✓ SUCCESS — generated image:\n${url}`);
      console.log(`Consumed credits: ${data.consumed_credit ?? data.consumed_credits ?? "?"}`);
      return;
    }
    if (["failed", "banned", "expired", "cancelled", "canceled"].includes(status)) {
      console.error(`\n✗ Task ${status}:`, JSON.stringify(data));
      process.exit(1);
    }
  }
  console.error("\n✗ Timed out waiting for the task.");
  process.exit(1);
}

main().catch((e) => {
  console.error("Diagnostic crashed:", e);
  process.exit(1);
});
