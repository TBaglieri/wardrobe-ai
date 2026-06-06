import { NextResponse } from "next/server";
import { buildCompleteWardrobePrompt } from "@/lib/wardrobe-outfit";

export const runtime = "nodejs";
export const maxDuration = 120;

type ClothingItem = {
  id: string;
  name: string;
  category: string;
  imageUrl: string;
  storagePath?: string;
};

type BodyProfile = {
  gender: string;
  ethnicity?: string;
  height: string;
  weight: string;
  bodyNotes?: string;
  clothingNotes?: string;
  modelSource?: string;
};

type TryOnRequestBody = {
  modelImageUrl: string;
  outfit: Record<string, ClothingItem>;
  bodyProfile: BodyProfile;
};

type ImageQuality = "low" | "medium" | "high" | "auto";
type ToFile = typeof import("openai").toFile;

const categoryOrder = ["Top", "Bottom", "Layer", "Shoes", "Accessories"];

function getErrorMessage(error: unknown) {
  if (error instanceof Error) return error.message;

  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

function safeText(value: unknown, fallback = "Not provided", limit = 900) {
  if (typeof value !== "string") return fallback;

  const trimmed = value.trim();
  if (!trimmed) return fallback;

  return trimmed.slice(0, limit);
}

function getMimeExtension(mimeType: string) {
  if (mimeType.includes("png")) return "png";
  if (mimeType.includes("webp")) return "webp";
  if (mimeType.includes("jpeg") || mimeType.includes("jpg")) return "jpg";
  return "png";
}

async function imageUrlToFile(
  imageUrl: string,
  name: string,
  index: number,
  toFile: ToFile
) {
  if (imageUrl.startsWith("data:")) {
    const match = imageUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);

    if (!match) {
      throw new Error(`Image ${name} is not a valid base64 image.`);
    }

    const [, mimeType, base64Payload] = match;
    const bytes = Buffer.from(base64Payload, "base64");

    return toFile(
      bytes,
      `${index}-${name}.${getMimeExtension(mimeType)}`,
      { type: mimeType }
    );
  }

  const response = await fetch(imageUrl);

  if (!response.ok) {
    throw new Error(`Could not fetch ${name}: ${response.status} ${response.statusText}`);
  }

  const mimeType = response.headers.get("content-type") || "image/png";

  if (!mimeType.startsWith("image/")) {
    throw new Error(`${name} did not resolve to an image.`);
  }

  const bytes = Buffer.from(await response.arrayBuffer());

  return toFile(
    bytes,
    `${index}-${name}.${getMimeExtension(mimeType)}`,
    { type: mimeType }
  );
}

function getSelectedGarments(outfit: Record<string, ClothingItem>) {
  return Object.values(outfit || {})
    .filter((item) => item?.imageUrl)
    .sort((a, b) => {
      const aIndex = categoryOrder.indexOf(a.category);
      const bIndex = categoryOrder.indexOf(b.category);

      return (aIndex === -1 ? 99 : aIndex) - (bIndex === -1 ? 99 : bIndex);
    })
    .slice(0, 15);
}

function buildPrompt(
  garments: ClothingItem[],
  outfit: Record<string, ClothingItem>,
  bodyProfile: BodyProfile
) {
  const modelDescription = [
    `${safeText(bodyProfile.gender, "adult")} presentation`,
    `${safeText(bodyProfile.ethnicity)} heritage`,
    `${safeText(bodyProfile.height)} inches tall`,
    `${safeText(bodyProfile.weight)} pounds`,
  ].join(", ");
  const wardrobePrompt = buildCompleteWardrobePrompt(outfit, {
    modelDescription,
    style: safeText(bodyProfile.clothingNotes, "", 180),
  });
  const garmentList = garments
    .map((garment, index) => {
      return `${index + 1}. ${garment.category}: ${garment.name}`;
    })
    .join("\n");

  return `
Create a polished wardrobe preview and virtual try-on preview.

Reference image 1 is the model/person/body source. If it is an uploaded person photo, preserve the person's identity, face, skin tone, pose, body proportions, and visible body details as closely as possible. If it is a default mannequin, use it only as a neutral 3D body pose and proportion guide.

Body profile:
- Gender/presentation: ${safeText(bodyProfile.gender)}
- Ethnicity/heritage to represent: ${safeText(bodyProfile.ethnicity)}
- Height: ${safeText(bodyProfile.height)} inches
- Weight: ${safeText(bodyProfile.weight)} pounds
- Body notes: ${safeText(bodyProfile.bodyNotes)}
- Model source: ${safeText(bodyProfile.modelSource)}

If the model source is a default Sketchfab model, reference image 1 is a synthetic mannequin render. Treat it as a pose, scale, and body-shape guide, not a real identity. Create a photorealistic adult model who matches the selected gender/presentation and ethnicity/heritage. Do not infer ethnicity from uploaded images; use only the user-selected profile when ethnicity is provided.

Reference images 2 and onward are user wardrobe items when provided. Preserve those user-provided items as the main styling elements, matching each item's color, cut, fabric, pattern, logos, and silhouette when possible. If no user wardrobe image is provided, use the default outfit pieces below.

User-provided wardrobe references:
${garmentList || "No user wardrobe reference images were provided."}

Completed outfit:
${wardrobePrompt.finalOutfitDescription}

Wardrobe generation prompt:
${wardrobePrompt.prompt}

Output requirements:
- Full-body 3D outfit model, head-to-toe visible, standing pose, centered in frame.
- All clothing clearly visible with realistic fit, drape, folds, proportions, and silhouette.
- Clean upscale wardrobe-app aesthetic, realistic lighting, and natural background.
- No product-only image, no flat lay, no cropped body, no extra people, no duplicate bodies, no watermarks, no text labels.
- If items conflict, prioritize outerwear over tops, tops over bottoms, shoes, then accessories.
`.trim();
}

export async function POST(request: Request) {
  try {
    const apiKey = process.env.OPENAI_API_KEY;

    if (!apiKey) {
      return NextResponse.json(
        {
          success: false,
          needsApiKey: true,
          message:
            "Add OPENAI_API_KEY to .env.local, then restart the dev server to enable AI try-on generation.",
        },
        { status: 400 }
      );
    }

    const body = (await request.json()) as TryOnRequestBody;
    const { modelImageUrl, outfit, bodyProfile } = body;

    if (!modelImageUrl) {
      return NextResponse.json(
        { success: false, message: "Upload a model/person image first." },
        { status: 400 }
      );
    }

    const garments = getSelectedGarments(outfit);

    const { default: OpenAI, toFile } = await import("openai");

    const inputImages = [
      await imageUrlToFile(modelImageUrl, "model-reference", 1, toFile),
      ...(await Promise.all(
        garments.map((garment, index) =>
          imageUrlToFile(
            garment.imageUrl,
            `${garment.category.toLowerCase()}-${garment.name}`,
            index + 2,
            toFile
          )
        )
      )),
    ];

    const client = new OpenAI({ apiKey });
    const model = process.env.OPENAI_IMAGE_MODEL || "gpt-image-1-mini";
    const requestedQuality = process.env.OPENAI_IMAGE_QUALITY || "medium";
    const quality: ImageQuality = ["low", "medium", "high", "auto"].includes(
      requestedQuality
    )
      ? (requestedQuality as ImageQuality)
      : "medium";

    const result = await client.images.edit({
      model,
      image: inputImages,
      prompt: buildPrompt(garments, outfit || {}, bodyProfile || ({} as BodyProfile)),
      size: "1024x1536",
      quality,
      output_format: "png",
      background: "auto",
    });

    const generatedImageBase64 = result.data?.[0]?.b64_json;

    if (!generatedImageBase64) {
      return NextResponse.json(
        {
          success: false,
          message: "OpenAI completed the request but did not return image data.",
        },
        { status: 502 }
      );
    }

    return NextResponse.json({
      success: true,
      message: `Generated a virtual try-on preview with ${model} using ${
        garments.length || "default"
      } wardrobe reference${garments.length === 1 ? "" : "s"}.`,
      generatedImageUrl: `data:image/png;base64,${generatedImageBase64}`,
      usage: result.usage || null,
    });
  } catch (error) {
    const message = getErrorMessage(error);

    console.error("AI try-on route error:", error);

    return NextResponse.json(
      {
        success: false,
        message: `AI try-on failed: ${message}`,
      },
      { status: 500 }
    );
  }
}
