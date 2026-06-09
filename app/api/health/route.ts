import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import {
  buildSupabaseStoragePath,
  getSupabaseAdmin,
  isDurableStorageConfigured,
  isHostedHttpsUrl,
  resolveTryonBucket,
  SUPABASE_3D_BUCKET,
  SUPABASE_TRYON_BUCKET,
} from "@/lib/supabase-admin";
import { normalizeSupabaseUrl } from "@/lib/supabase-url";
import { hasFashnKey } from "@/lib/fashn-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Server-side environment self-check for 2D image hosting. Returns NO secrets —
 * only the KIND of the service key (decoded role claim, not the key itself),
 * bucket names, the generated test path, and the exact upload error.
 *
 *   GET /api/health         -> config + bucket list (no writes)
 *   GET /api/health?test=1  -> also does a real test upload + signed URL + cleanup
 */
/** Trim whitespace + strip accidental surrounding quotes before classifying. */
function sanitizeKey(k: string | undefined): string {
  return (k || "").trim().replace(/^['"]|['"]$/g, "");
}

function keyKind(raw: string | undefined): string {
  const k = sanitizeKey(raw);
  if (!k) return "missing";
  if (k.startsWith("sb_secret_")) return "sb_secret (new service key) ✓";
  if (k.startsWith("sb_publishable_")) return "sb_publishable — WRONG: this is the PUBLIC key ✗";
  const part = k.split(".")[1];
  if (!part) return "unrecognized (not a JWT or sb_ key)";
  try {
    const payload = JSON.parse(Buffer.from(part, "base64").toString("utf8")) as { role?: string };
    const role = String(payload.role || "");
    if (role === "service_role") return "service_role JWT ✓";
    if (role === "anon") return "anon JWT — WRONG: use the service_role key ✗";
    return `JWT role=${role || "?"}`;
  } catch {
    return "unrecognized format";
  }
}

/** Classify the BROWSER (publishable/anon) key — only publishable/anon are safe in the browser. */
function classifyBrowserKey(raw: string | undefined): { type: string; safe: boolean } {
  const k = sanitizeKey(raw);
  if (!k) return { type: "missing", safe: false };
  if (k.startsWith("sb_publishable_")) return { type: "publishable", safe: true };
  if (k.startsWith("sb_secret_")) return { type: "secret (server-only) — WRONG in browser", safe: false };
  const part = k.split(".")[1];
  if (!part) return { type: "unrecognized", safe: false };
  try {
    const role = String((JSON.parse(Buffer.from(part, "base64").toString("utf8")) as { role?: string }).role || "");
    if (role === "anon") return { type: "anon JWT", safe: true };
    if (role === "service_role") return { type: "service_role JWT (server-only) — WRONG in browser", safe: false };
    return { type: `JWT role=${role || "?"}`, safe: false };
  } catch {
    return { type: "unrecognized", safe: false };
  }
}

function supabaseHost(): string {
  try {
    return new URL(process.env.NEXT_PUBLIC_SUPABASE_URL || "").host || "?";
  } catch {
    return "?";
  }
}

export async function GET(request: Request) {
  const runTest = new URL(request.url).searchParams.get("test") === "1";
  const rawUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || "").trim();
  let urlPathname = "?";
  try {
    urlPathname = new URL(rawUrl).pathname;
  } catch {
    /* ignore */
  }
  const report: Record<string, unknown> = {
    ok: false,
    note: "No secrets are included in this response (only the key's role claim, never the key).",
    nodeEnv: process.env.NODE_ENV,
    supabaseHost: supabaseHost(),
    supabaseUrlPathname: urlPathname, // should be "" or "/"; anything else mis-routes the SDK
    supabaseUrlHasPath: urlPathname !== "" && urlPathname !== "/",
    normalizedUrl: normalizeSupabaseUrl(rawUrl), // the origin the client actually uses (public value)
    supabaseUrlHasTrailingSlash: /\/$/.test(rawUrl),
    supabaseUrlHasWhitespace: rawUrl !== (process.env.NEXT_PUBLIC_SUPABASE_URL || ""),
    serviceKeyPresent: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY),
    serviceKeyKind: keyKind(process.env.SUPABASE_SERVICE_ROLE_KEY),
    // The browser/auth client must use the PUBLISHABLE/ANON key — a secret or
    // service_role key here triggers "Forbidden use of secret API key in browser".
    browserKey: (() => {
      const fromPublishable = Boolean(process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
      const k = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
      const c = classifyBrowserKey(k);
      const sk = sanitizeKey(k);
      return {
        fromVar: fromPublishable
          ? "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"
          : process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
            ? "NEXT_PUBLIC_SUPABASE_ANON_KEY"
            : "(none set)",
        type: c.type,
        safeForBrowser: c.safe,
        // Non-sensitive shape hints (the browser key is a PUBLIC value). These help
        // identify a wrong/truncated paste without revealing a usable credential.
        length: sk.length,
        prefix: sk.slice(0, 6),
        dotSegments: sk ? sk.split(".").length : 0,
      };
    })(),
    preferredBucket: SUPABASE_TRYON_BUCKET,
    fallbackBucket: SUPABASE_3D_BUCKET,
    durableStorageConfigured: isDurableStorageConfigured(),
    fashnKeyPresent: hasFashnKey(),
  };

  if (report.supabaseUrlHasPath) {
    report.recommendation = `NEXT_PUBLIC_SUPABASE_URL has a PATH ("${urlPathname}") — it must be ONLY the project origin. The app now reduces it to ${normalizeSupabaseUrl(rawUrl)} automatically; set the Vercel env var to exactly that (no path, no trailing slash) and redeploy.`;
  } else if (/\/$/.test(rawUrl)) {
    report.recommendation =
      "NEXT_PUBLIC_SUPABASE_URL has a trailing slash. The app now strips it automatically, but for cleanliness remove it in your Vercel env var and redeploy.";
  }

  const admin = getSupabaseAdmin();
  if (!admin) {
    report.error =
      "Supabase admin client unavailable. NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are both required (server-side).";
    return NextResponse.json(report, { status: 200 });
  }

  try {
    const { data, error } = await admin.storage.listBuckets();
    report.listBuckets = error
      ? { error: error.message }
      : (data || []).map((b) => `${b.name}(${b.public ? "public" : "private"})`);
  } catch (e) {
    report.listBuckets = { threw: e instanceof Error ? e.message : String(e) };
  }

  let resolvedBucket = "";
  try {
    resolvedBucket = await resolveTryonBucket();
    report.resolvedBucket = resolvedBucket;
  } catch (e) {
    report.resolvedBucket = { error: e instanceof Error ? e.message : String(e) };
  }

  if (runTest && resolvedBucket) {
    const path = buildSupabaseStoragePath({
      guestId: "healthcheck",
      type: "diagnostics",
      id: randomUUID(),
      extension: "png",
    });
    report.testPath = path;
    report.testPathFlags = {
      startsWithSlash: path.startsWith("/"),
      hasDoubleSlash: path.includes("//"),
      containsHttpOrBlob: /https?:\/\/|blob:/i.test(path),
      bucketNameInPath: path.startsWith(`${resolvedBucket}/`),
    };
    // Smallest valid PNG (1x1).
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M8AAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
      "base64"
    );
    const up = await admin.storage.from(resolvedBucket).upload(path, png, { contentType: "image/png", upsert: true });
    if (up.error) {
      const err = up.error as { message: string; name?: string; statusCode?: string | number };
      report.testUpload = { ok: false, bucket: resolvedBucket, message: err.message, name: err.name, statusCode: err.statusCode };
    } else {
      report.testUpload = { ok: true, bucket: resolvedBucket };
      const sign = await admin.storage.from(resolvedBucket).createSignedUrl(path, 60);
      if (sign.error || !sign.data?.signedUrl) {
        report.testSignedUrl = { error: sign.error?.message || "no url" };
      } else {
        let host = "?";
        try {
          host = new URL(sign.data.signedUrl).host;
        } catch {
          /* ignore */
        }
        report.testSignedUrl = { isHttps: isHostedHttpsUrl(sign.data.signedUrl), host };
      }
      await admin.storage.from(resolvedBucket).remove([path]).catch(() => {});
      report.ok = true;
    }
  } else if (!runTest) {
    report.hint = "Append ?test=1 to also run a real upload + signed-URL test (writes a tiny file, then deletes it).";
  }

  return NextResponse.json(report, { status: 200 });
}
