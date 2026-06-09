import { NextResponse } from "next/server";
import { createShareRecord } from "@/lib/share-store";
import type { ShareKind } from "@/lib/share-link";

export const runtime = "nodejs";

type Body = {
  kind?: ShareKind;
  imageUrl?: string;
  modelUrl?: string;
  title?: string;
  description?: string;
};

/**
 * Create a share record and return a CLEAN short id. The client shares
 * `/share/<shareId>` — never the raw asset URLs. Soft-fails (success:false) so
 * the client can fall back to a self-contained link if storage is unavailable.
 */
export async function POST(request: Request) {
  let body: Body = {};
  try {
    body = (await request.json()) as Body;
  } catch {
    /* ignore */
  }
  const shareId = await createShareRecord({
    kind: body.kind === "3d" ? "3d" : "2d",
    imageUrl: body.imageUrl,
    modelUrl: body.modelUrl,
    title: body.title,
    description: body.description,
  });
  if (!shareId) {
    return NextResponse.json({ success: false }, { status: 200 });
  }
  return NextResponse.json({ success: true, shareId, path: `/share/${shareId}` });
}
