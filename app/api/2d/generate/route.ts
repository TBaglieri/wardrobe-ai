import { NextResponse } from "next/server";
import {
  createFashnRun,
  FashnError,
  hasFashnKey,
  logFashnConfigPresence,
  pollFashnRun,
} from "@/lib/fashn-client";
import { prepareTryOnImage } from "@/lib/tryon-prep";
import { isDurableStorageConfigured } from "@/lib/supabase-admin";

export const runtime = "nodejs";
// Build prompt + host <=2 direct refs + create FASHN run + poll. Kept under the
// serverless cap; very slow runs may need async start+poll (like 3D) or a paid plan.
export const maxDuration = 60;

type ClothingItem = {
  id?: string;
  name?: string;
  category?: string;
  imageUrl?: string;
  description?: string;
};

type RequestBody = {
  outfit?: Record<string, ClothingItem>;
  directRefIds?: string[];
  styleNotes?: string;
  bodyProfile?: {
    identitySummary?: string;
    age?: string;
    gender?: string;
    ethnicity?: string;
    height?: string;
    weight?: string;
    skinTone?: string;
    bodyType?: string;
    hairColor?: string;
    hairStyle?: string;
    clothingNotes?: string;
  };
};

const PROMPT_MAX = 1800;

function categoryOf(item: ClothingItem): string {
  const v = (item.category || "").toLowerCase();
  if (v.includes("access")) return "Accessories";
  if (/(layer|jacket|coat|outerwear|hoodie)/.test(v)) return "Layer";
  if (/(shoe|sneaker|boot)/.test(v)) return "Shoes";
  if (/(bottom|pant|jean|trouser|short|skirt)/.test(v)) return "Bottom";
  if (/(top|shirt|tee)/.test(v)) return "Top";
  return "Item";
}

function describe(item: ClothingItem) {
  return { id: item.id || "", category: categoryOf(item), name: (item.name || "selected item").trim() };
}

// Auto-pick: Top + Bottom first (the common, central pairing), then Layer, Shoes,
// Accessories. The client can override which two via directRefIds.
function autoPickDirect(outfit: Record<string, ClothingItem>): ClothingItem[] {
  const order = ["Top", "Bottom", "Layer", "Shoes", "Accessories"];
  return order
    .map((c) => outfit[c])
    .filter((i): i is ClothingItem => Boolean(i && (i.imageUrl || i.name)))
    .slice(0, 2);
}

function supportingLine(d: { category: string; name: string }): string {
  if (d.category === "Shoes") return `- Shoes: include shoes similar to ${d.name}`;
  if (d.category === "Accessories") return `- Accessories: include accessories similar to ${d.name} if possible`;
  if (d.category === "Layer") return `- Layer: include a layer similar to ${d.name} if compatible`;
  return `- ${d.category}: include an item similar to ${d.name}`;
}

function modelDetailsText(bp: RequestBody["bodyProfile"]): string {
  const summary = (bp?.identitySummary || "").trim();
  if (summary) return summary;
  const parts = [
    bp?.age && `${bp.age}`,
    bp?.gender,
    bp?.height,
    bp?.weight,
    bp?.skinTone && `${bp.skinTone} skin tone`,
    bp?.ethnicity,
    bp?.hairColor && `${bp.hairColor} hair`,
    bp?.bodyType,
  ].filter(Boolean);
  return parts.join(", ") || "a realistic adult fashion model with neutral appearance";
}

function buildCategorySupport(
  outfit: Record<string, ClothingItem>,
  directIds: Set<string>
): Record<string, string> {
  const support: Record<string, string> = {};
  for (const cat of ["Top", "Bottom", "Shoes", "Layer", "Accessories"]) {
    const item = outfit[cat];
    support[cat] = !item ? "not_selected" : directIds.has(item.id || "") ? "applied" : "best_effort";
  }
  return support;
}

function buildFashnPrompt(args: {
  primary: { category: string; name: string };
  supporting: { category: string; name: string }[];
  modelDetails: string;
  styleNotes: string;
}): string {
  const supportingLines = args.supporting.length
    ? args.supporting.map(supportingLine).join("\n")
    : "- (none)";
  const prompt = [
    "Create a realistic full-body fashion model image based on the selected outfit references (product-to-model).",
    "",
    `Primary product image (the attached reference — reproduce it closely): ${args.primary.category} — ${args.primary.name}.`,
    "",
    "Additional selected outfit items to include through prompt guidance:",
    supportingLines,
    "",
    `Model details: ${args.modelDetails}.`,
    `User style notes: ${args.styleNotes || "none"}.`,
    "",
    "Generation rules: preserve the attached product image closely; include the additional items as much as possible; create a coherent complete outfit; full body visible head to toe; realistic product-to-model fashion photography; natural pose unless the notes request one; clean professional background or the requested scene.",
    "Avoid: cropped feet, distorted hands, ignored selected items, wrong colors, unrealistic anatomy, or random outfit substitutions.",
  ].join("\n");
  return prompt.length > PROMPT_MAX ? `${prompt.slice(0, PROMPT_MAX - 1)}…` : prompt;
}

function jsonError(message: string, status = 400, extra: Record<string, unknown> = {}) {
  return NextResponse.json({ success: false, provider: "fashn", message, ...extra }, { status });
}

export async function POST(request: Request) {
  try {
    logFashnConfigPresence("2D generate request");

    if (!hasFashnKey()) {
      return jsonError(
        "AI outfit preview provider is not configured. Add FASHN_API_KEY to .env.local (or your Vercel env), then restart the dev server.",
        400,
        { needsApiKey: true }
      );
    }
    if (!isDurableStorageConfigured()) {
      return jsonError(
        "AI outfit preview needs hosted image URLs. Configure Supabase Storage (SUPABASE_SERVICE_ROLE_KEY) so uploads can be hosted before generation."
      );
    }

    const body = (await request.json()) as RequestBody;
    const outfit = body.outfit || {};
    const allItems = Object.values(outfit).filter((i) => i && (i.imageUrl || i.name));
    if (!allItems.length) {
      return jsonError("Select at least one clothing item for the AI outfit preview.");
    }

    // FASHN product-to-model accepts ONE product image. The top-priority direct
    // reference is that image; everything else (a 2nd reference + all supporting
    // items) is described in the prompt.
    const requestedIds = (body.directRefIds || []).filter(Boolean);
    let directItems = requestedIds
      .map((id) => allItems.find((i) => i.id === id))
      .filter((i): i is ClothingItem => Boolean(i))
      .slice(0, 2);
    if (!directItems.length) directItems = autoPickDirect(outfit);
    const primaryItem = directItems[0];
    if (!primaryItem) {
      return jsonError("Choose at least one clothing item as the direct reference.");
    }
    const describedItems = allItems.filter((i) => (i.id || "") !== (primaryItem.id || ""));

    // Host the single primary reference (upscale to >=512 + Supabase signed URL).
    const owner = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    let productImage = "";
    if (primaryItem.imageUrl && !primaryItem.imageUrl.startsWith("blob:")) {
      try {
        const prepared = await prepareTryOnImage(
          primaryItem.imageUrl,
          describe(primaryItem).category.toLowerCase(),
          owner
        );
        productImage = prepared.url;
      } catch (prepError) {
        const msg = prepError instanceof Error ? prepError.message : String(prepError);
        if (process.env.NODE_ENV !== "production") {
          console.log("[fashn] primary ref hosting failed", { message: msg });
        }
        return jsonError(
          `Could not host the primary reference image (${msg}). Re-upload it — FASHN needs a Supabase-hosted URL, not a blob: or localhost URL.`
        );
      }
    }
    if (!productImage) {
      return jsonError(
        "Could not host the primary reference image — the selected item has no usable image. Re-upload it before generating."
      );
    }

    const primaryDesc = describe(primaryItem);
    const supportingDesc = describedItems.map((i) => {
      const d = describe(i);
      return { category: d.category, name: d.name };
    });
    const modelDetails = modelDetailsText(body.bodyProfile);
    const styleNotes = (body.styleNotes || body.bodyProfile?.clothingNotes || "").trim();
    const prompt = buildFashnPrompt({
      primary: { category: primaryDesc.category, name: primaryDesc.name },
      supporting: supportingDesc,
      modelDetails,
      styleNotes,
    });

    if (process.env.NODE_ENV !== "production") {
      console.log("[fashn] 2D generate plan", {
        provider: "fashn",
        model: process.env.FASHN_MODEL_NAME?.trim() || "product-to-model",
        primaryCategory: primaryDesc.category,
        productImageHosted: Boolean(productImage),
        supportingCount: supportingDesc.length,
        supportingCategories: supportingDesc.map((d) => d.category),
        promptChars: prompt.length,
      });
    }

    const runId = await createFashnRun({ prompt, productImage });
    if (process.env.NODE_ENV !== "production") console.log("[fashn] run created", { runId });
    const { url } = await pollFashnRun(runId);
    if (process.env.NODE_ENV !== "production") console.log("[fashn] run complete", { runId, hasUrl: Boolean(url) });

    const note = supportingDesc.length
      ? ` ${[...new Set(supportingDesc.map((d) => d.category))].join(", ")} added as prompt guidance.`
      : "";

    return NextResponse.json({
      success: true,
      generatedImageUrl: url,
      provider: "fashn",
      taskId: runId,
      prompt,
      message: `Generated an AI outfit preview (${primaryDesc.category}).${note}`,
      meta: {
        provider: "fashn",
        endpoint: "product-to-model",
        mode: "default (model does not expose a mode knob)",
        resolution: "default",
        costTier: "product-to-model default",
        directReferences: [{ category: primaryDesc.category, name: primaryDesc.name }],
        supportingItems: supportingDesc,
        categorySupport: buildCategorySupport(outfit, new Set([primaryItem.id || ""])),
        finalPrompt: prompt,
        userStyleNotes: styleNotes,
        modelDetails,
      },
    });
  } catch (error) {
    if (error instanceof FashnError) {
      const status = error.status >= 400 && error.status < 600 ? error.status : 502;
      return jsonError(`AI outfit preview failed: ${error.message.replace(/^FASHN \d+:\s*/, "")}`, status);
    }
    const message = error instanceof Error ? error.message : "AI outfit preview failed.";
    return jsonError(message, 500);
  }
}
