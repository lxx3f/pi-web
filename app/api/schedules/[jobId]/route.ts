import { NextResponse } from "next/server";
import { errorMessage } from "@/lib/errors";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";
import { startScheduler } from "@/lib/scheduler/instrumentation";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ jobId: string }> };

async function service() {
  const scheduler = await startScheduler();
  if (!scheduler) throw new Error("Scheduler is unavailable during the build");
  return scheduler;
}
function failure(error: unknown) {
  const message = errorMessage(error);
  return NextResponse.json({ error: message }, { status: /not found/i.test(message) ? 404 : 400 });
}

export async function PATCH(req: Request, context: Context) {
  if (!isApiRequestAllowed(req)) return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  if (!hasJsonContentType(req)) return NextResponse.json({ error: "Content-Type must be application/json" }, { status: 415 });
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await req.json();
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid JSON body");
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (typeof body.enabled !== "boolean" || Object.keys(body).some((key) => key !== "enabled")) {
    return NextResponse.json({ error: "PATCH accepts only a boolean enabled field" }, { status: 400 });
  }
  try {
    const { jobId } = await context.params;
    return NextResponse.json((await service()).setEnabled(jobId, body.enabled));
  } catch (error) {
    return failure(error);
  }
}

export async function DELETE(req: Request, context: Context) {
  if (!isApiRequestAllowed(req)) return NextResponse.json({ error: "Untrusted API request" }, { status: 403 });
  try {
    const { jobId } = await context.params;
    (await service()).delete(jobId);
    return NextResponse.json({ deleted: true });
  } catch (error) {
    return failure(error);
  }
}
