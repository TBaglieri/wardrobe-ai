import { Client, handle_file } from "@gradio/client";
import { NextResponse } from "next/server";

type ClothingItem = {
  id: string;
  name: string;
  category: string;
  imageUrl: string;
  storagePath: string;
};

type TryOnRequestBody = {
  modelImageUrl: string;
  outfit: Record<string, ClothingItem>;
};

const SPACES_TO_TRY = [
  "yisol/IDM-VTON",
  "freddyaboulton/IDM-VTON",
  "bao19/IDM-VTON-API",
];

function pickMainGarment(outfit: Record<string, ClothingItem>) {
  return (
    outfit.Top ||
    outfit.Outerwear ||
    outfit.Bottom ||
    outfit.Shoes ||
    outfit.Accessory ||
    null
  );
}

function findImageUrl(value: unknown): string | null {
  if (!value) return null;

  if (typeof value === "string") {
    if (value.startsWith("http")) return value;
    return null;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findImageUrl(item);
      if (found) return found;
    }
  }

  if (typeof value === "object") {
    const objectValue = value as Record<string, unknown>;

    for (const nestedValue of Object.values(objectValue)) {
      const found = findImageUrl(nestedValue);
      if (found) return found;
    }
  }

  return null;
}

function getErrorMessage(error: unknown) {
  if (error instanceof Error) return error.message;

  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

async function trySpace(
  spaceName: string,
  modelImageUrl: string,
  garment: ClothingItem
) {
  console.log(`Trying Hugging Face Space: ${spaceName}`);

  const client = await Client.connect(spaceName);

  const result = await client.predict("/tryon", {
    dict: handle_file(modelImageUrl),
    garm_img: handle_file(garment.imageUrl),
    garment_des: garment.name || "clothing item",
    is_checked: true,
    is_checked_crop: false,
    denoise_steps: 30,
    seed: 42,
  });

  console.log(`Raw result from ${spaceName}:`, JSON.stringify(result.data, null, 2));

  const generatedImageUrl = findImageUrl(result.data);

  if (!generatedImageUrl) {
    throw new Error(`${spaceName} responded, but no generated image URL was found.`);
  }

  return generatedImageUrl;
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as TryOnRequestBody;

    const { modelImageUrl, outfit } = body;

    if (!modelImageUrl) {
      return NextResponse.json(
        { success: false, message: "Upload a model/person image first." },
        { status: 400 }
      );
    }

    const garment = pickMainGarment(outfit || {});

    if (!garment) {
      return NextResponse.json(
        { success: false, message: "Pick at least one clothing item first." },
        { status: 400 }
      );
    }

    const errors: string[] = [];

    for (const spaceName of SPACES_TO_TRY) {
      try {
        const generatedImageUrl = await trySpace(
          spaceName,
          modelImageUrl,
          garment
        );

        return NextResponse.json({
          success: true,
          message: `Generated AI try-on using ${garment.name} with ${spaceName}.`,
          generatedImageUrl,
        });
      } catch (error) {
        const message = getErrorMessage(error);
        console.error(`${spaceName} failed:`, message);
        errors.push(`${spaceName}: ${message}`);
      }
    }

    return NextResponse.json(
      {
        success: false,
        message:
          "All free Hugging Face try-on Spaces failed. This usually means they are sleeping, broken, busy, or their API changed.",
        errors,
      },
      { status: 500 }
    );
  } catch (error) {
    const message = getErrorMessage(error);

    console.error("Free try-on route error:", error);

    return NextResponse.json(
      {
        success: false,
        message: `Free try-on failed: ${message}`,
      },
      { status: 500 }
    );
  }
}