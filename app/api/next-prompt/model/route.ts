import { NextResponse } from "next/server";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";
import { errorMessage } from "@/lib/errors";
import { isRecord } from "@/lib/is-record";
import {
  readNextPromptModel,
  writeNextPromptModel,
  type NextPromptModelOverride,
} from "@/lib/next-prompt/model-preference";

export const dynamic = "force-dynamic";

// Settings › General's default prediction model for `/next`: pi-web's own
// `nextPromptModel` key in the global settings.json (null = the session's
// current model). Read fresh on each prediction, so a save reaches open
// sessions with no push. Shape-only validation; an unknown provider/model
// falls back to the session model at generation time.

export function GET() {
  try {
    return NextResponse.json({ model: readNextPromptModel() ?? null });
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: 500 });
  }
}

export async function PUT(req: Request) {
  if (!isApiRequestAllowed(req)) {
    return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  }
  if (!hasJsonContentType(req)) {
    return NextResponse.json({ error: "Content-Type must be application/json" }, { status: 415 });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!isRecord(body) || !Object.hasOwn(body, "model")) {
    return NextResponse.json({ error: "model must be { provider, modelId } or null" }, { status: 400 });
  }
  const raw = body.model;
  let model: NextPromptModelOverride | null = null;
  if (raw !== null) {
    const provider = isRecord(raw) && typeof raw.provider === "string" ? raw.provider.trim() : "";
    const modelId = isRecord(raw) && typeof raw.modelId === "string" ? raw.modelId.trim() : "";
    if (!provider || !modelId) {
      return NextResponse.json({ error: "model must be { provider, modelId } or null" }, { status: 400 });
    }
    model = { provider, modelId };
  }
  try {
    const saved = await writeNextPromptModel(model);
    return NextResponse.json({ model: saved ?? null });
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: 500 });
  }
}
