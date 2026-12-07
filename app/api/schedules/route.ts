import { NextResponse } from "next/server";
import { errorMessage } from "@/lib/errors";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";
import { startScheduler } from "@/lib/scheduler/instrumentation";
import type { ScheduleJobInput } from "@/lib/scheduler/types";

export const dynamic = "force-dynamic";

async function service() {
  const scheduler = await startScheduler();
  if (!scheduler) throw new Error("Scheduler is unavailable during the build");
  return scheduler;
}

function failure(error: unknown) {
  const message = errorMessage(error);
  return NextResponse.json({ error: message }, { status: /not found/i.test(message) ? 404 : 400 });
}

export async function GET() {
  try {
    return NextResponse.json((await service()).list(), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: errorMessage(error) }, { status: 500 });
  }
}

export async function POST(req: Request) {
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
  const input = {
    name: body.name,
    prompt: body.prompt,
    sessionId: body.sessionId,
    cwd: body.cwd,
    modelId: body.modelId,
    modelProvider: body.modelProvider,
    kind: body.kind ?? "once",
    dueAt: body.dueAt,
    cron: body.cron,
    timeZone: body.timeZone ?? "UTC",
    enabled: body.enabled ?? true,
  } as ScheduleJobInput;
  try {
    return NextResponse.json((await service()).create(input), { status: 201 });
  } catch (error) {
    return failure(error);
  }
}
