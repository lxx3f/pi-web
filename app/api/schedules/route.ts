import { NextResponse } from "next/server";
import { errorMessage } from "@/lib/errors";
import { hasJsonContentType, isApiRequestAllowed } from "@/lib/request-security";
import { startScheduler } from "@/lib/scheduler/instrumentation";
import { getLiveRpcSession } from "@/lib/rpc-manager";
import { readSessionHeader, resolveSessionPath } from "@/lib/session-reader";
import type { ScheduleJobInput } from "@/lib/scheduler/types";

export const dynamic = "force-dynamic";

async function service() {
  const scheduler = await startScheduler();
  if (!scheduler) throw new Error("Scheduler is unavailable during the build");
  return scheduler;
}

async function authoritativeCwd(sessionId: unknown): Promise<{ sessionId: string; cwd: string }> {
  if (typeof sessionId !== "string" || !sessionId.trim()) throw new Error("Session not found");
  const id = sessionId.trim();
  const live = getLiveRpcSession(id);
  if (live) return { sessionId: id, cwd: live.cwd };
  const filePath = await resolveSessionPath(id);
  const cwd = filePath ? readSessionHeader(filePath)?.cwd : undefined;
  if (!cwd) throw new Error("Session not found");
  return { sessionId: id, cwd };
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
  let target: { sessionId: string; cwd: string };
  try {
    target = await authoritativeCwd(body.sessionId);
  } catch (error) {
    return failure(error);
  }
  const input = {
    name: body.name,
    prompt: body.prompt,
    sessionId: target.sessionId,
    // cwd is owned by the selected session, never by the browser payload.
    cwd: target.cwd,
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
