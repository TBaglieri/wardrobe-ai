import { NextResponse } from "next/server";

export const runtime = "nodejs";

type ClothingItem = {
  id: string;
  name: string;
  category: string;
};

type BodyProfile = {
  gender: string;
  ethnicity: string;
  height: string;
  weight: string;
  bodyNotes?: string;
};

type StylistRequestBody = {
  message: string;
  wardrobe: ClothingItem[];
  bodyProfile: BodyProfile;
};

type StylistResponse = {
  outfitName: string;
  reply: string;
  selectedItemIds: string[];
  stylingNotes: string;
  missingCategories: string[];
};

const categoryPriority = ["Top", "Outerwear", "Bottom", "Shoes", "Accessory"];

function getErrorMessage(error: unknown) {
  if (error instanceof Error) return error.message;

  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

function pickByCategory(wardrobe: ClothingItem[], category: string) {
  return wardrobe.find((item) => item.category === category);
}

function makeLocalStylingPlan(
  message: string,
  wardrobe: ClothingItem[]
): StylistResponse {
  const lowerMessage = message.toLowerCase();
  const wantsSummer =
    lowerMessage.includes("summer") ||
    lowerMessage.includes("hot") ||
    lowerMessage.includes("beach") ||
    lowerMessage.includes("warm");
  const wantsFormal =
    lowerMessage.includes("formal") ||
    lowerMessage.includes("date") ||
    lowerMessage.includes("dinner") ||
    lowerMessage.includes("work");

  const selectedItems = categoryPriority
    .map((category) => pickByCategory(wardrobe, category))
    .filter(Boolean) as ClothingItem[];

  const selectedItemIds = selectedItems.map((item) => item.id);
  const missingCategories = categoryPriority.filter(
    (category) => !selectedItems.some((item) => item.category === category)
  );

  const vibe = wantsSummer
    ? "summer-ready"
    : wantsFormal
      ? "polished"
      : "balanced everyday";

  return {
    outfitName: `${vibe[0].toUpperCase()}${vibe.slice(1)} outfit`,
    reply:
      selectedItems.length > 0
        ? `I pulled together a ${vibe} look from your closet. Upload more items for better matching across every category.`
        : "Upload a few clothing items first and I can build an outfit from your closet.",
    selectedItemIds,
    stylingNotes: `Style this as a ${vibe} outfit. Keep the proportions natural and prioritize comfort, clean layering, and visible garment details.`,
    missingCategories,
  };
}

function cleanStylistPlan(
  plan: Partial<StylistResponse>,
  wardrobe: ClothingItem[]
): StylistResponse {
  const knownIds = new Set(wardrobe.map((item) => item.id));
  const selectedItemIds = Array.isArray(plan.selectedItemIds)
    ? plan.selectedItemIds.filter((id) => knownIds.has(id)).slice(0, 5)
    : [];

  return {
    outfitName:
      typeof plan.outfitName === "string" && plan.outfitName.trim()
        ? plan.outfitName.trim().slice(0, 80)
        : "Styled outfit",
    reply:
      typeof plan.reply === "string" && plan.reply.trim()
        ? plan.reply.trim().slice(0, 600)
        : "I picked an outfit from your uploaded closet.",
    selectedItemIds,
    stylingNotes:
      typeof plan.stylingNotes === "string" && plan.stylingNotes.trim()
        ? plan.stylingNotes.trim().slice(0, 900)
        : "Create a cohesive outfit using the selected closet items.",
    missingCategories: Array.isArray(plan.missingCategories)
      ? plan.missingCategories.filter((category) =>
          categoryPriority.includes(String(category))
        )
      : [],
  };
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as StylistRequestBody;
    const message = body.message?.trim();
    const wardrobe = Array.isArray(body.wardrobe) ? body.wardrobe : [];

    if (!message) {
      return NextResponse.json(
        { success: false, message: "Tell the stylist what kind of outfit you want." },
        { status: 400 }
      );
    }

    if (wardrobe.length === 0) {
      return NextResponse.json({
        success: true,
        plan: makeLocalStylingPlan(message, wardrobe),
        usedFallback: true,
      });
    }

    const apiKey = process.env.OPENAI_API_KEY;

    if (!apiKey) {
      return NextResponse.json({
        success: true,
        plan: makeLocalStylingPlan(message, wardrobe),
        usedFallback: true,
      });
    }

    const { default: OpenAI } = await import("openai");
    const client = new OpenAI({ apiKey });
    const model = process.env.OPENAI_STYLIST_MODEL || "gpt-4.1-mini";

    const completion = await client.chat.completions.create({
      model,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content:
            "You are a professional wardrobe stylist inside a virtual try-on app. Return only valid JSON with keys outfitName, reply, selectedItemIds, stylingNotes, and missingCategories. Choose at most one item per clothing category. Only use item ids that exist in the provided wardrobe. Do not invent clothing.",
        },
        {
          role: "user",
          content: JSON.stringify({
            request: message,
            bodyProfile: body.bodyProfile,
            categories: categoryPriority,
            wardrobe,
          }),
        },
      ],
    });

    const content = completion.choices[0]?.message?.content;

    if (!content) {
      throw new Error("The stylist model did not return a response.");
    }

    const parsed = JSON.parse(content) as Partial<StylistResponse>;
    const plan = cleanStylistPlan(parsed, wardrobe);

    if (plan.selectedItemIds.length === 0) {
      return NextResponse.json({
        success: true,
        plan: makeLocalStylingPlan(message, wardrobe),
        usedFallback: true,
      });
    }

    return NextResponse.json({
      success: true,
      plan,
      usedFallback: false,
    });
  } catch (error) {
    const message = getErrorMessage(error);

    console.error("Stylist route error:", error);

    return NextResponse.json(
      {
        success: false,
        message: `Stylist failed: ${message}`,
      },
      { status: 500 }
    );
  }
}
