"use client";

import { useCallback, useEffect, useState } from "react";
import type { SessionInfo } from "@/lib/types";
import type { ScheduleJob, ScheduleState } from "@/lib/scheduler/types";
import { useI18n } from "@/hooks/useI18n";
import type { Translate } from "@/lib/i18n/types";

type Props = { sessions: SessionInfo[]; onClose: () => void };
type FormState = { name: string; prompt: string; sessionId: string; kind: "once" | "cron"; dueAt: string; cron: string; timeZone: string };

function browserTimeZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}
function localDateTimeValue() {
  const date = new Date(Date.now() + 60 * 60 * 1000);
  const offset = date.getTimezoneOffset() * 60 * 1000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}
function jobLabel(job: ScheduleJob) {
  return job.name || job.prompt.slice(0, 60);
}
function lastStatusLabel(status: NonNullable<ScheduleJob["lastStatus"]>, t: Translate) {
  if (status === "completed") return t("scheduler.completed");
  if (status === "failed") return t("scheduler.failed");
  if (status === "cancelled") return t("scheduler.cancelled");
  if (status === "missed") return t("scheduler.missed");
  if (status === "skipped") return t("scheduler.skippedStatus");
  return t("scheduler.enabled");
}
function jobStatus(job: ScheduleJob, t: Translate) {
  if (job.pendingExecution) return t("scheduler.running");
  if (job.kind === "once" && job.lastStatus) return lastStatusLabel(job.lastStatus, t);
  return job.enabled ? (job.lastStatus ? lastStatusLabel(job.lastStatus, t) : t("scheduler.enabled")) : t("scheduler.paused");
}
function sessionLabel(sessions: SessionInfo[], sessionId: string) {
  const session = sessions.find((session) => session.id === sessionId);
  return session?.name || sessionId;
}

function filterSessions(sessions: SessionInfo[], query: string) {
  const normalized = query.trim().toLocaleLowerCase();
  if (!normalized) return sessions;
  return sessions.filter((session) => [session.name, session.id, session.cwd]
    .some((value) => value?.toLocaleLowerCase().includes(normalized)));
}

export function SchedulerManager({ sessions, onClose }: Props) {
  const { t } = useI18n();
  const [jobs, setJobs] = useState<ScheduleJob[]>([]);
  const [state, setState] = useState<ScheduleState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sessionQuery, setSessionQuery] = useState("");
  const [form, setForm] = useState<FormState>({
    name: "", prompt: "", sessionId: sessions[0]?.id ?? "", kind: "once",
    dueAt: localDateTimeValue(), cron: "0 9 * * *", timeZone: browserTimeZone(),
  });

  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/schedules", { cache: "no-store" });
      const body = await response.json() as ScheduleState & { error?: string };
      if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
      setJobs(body.jobs);
      setState(body);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 5000);
    return () => clearInterval(timer);
  }, [refresh]);

  const update = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
  };
  const filteredSessions = filterSessions(sessions, sessionQuery);
  const updateSessionQuery = (value: string) => {
    setSessionQuery(value);
    const matches = filterSessions(sessions, value);
    if (!matches.some((session) => session.id === form.sessionId)) {
      update("sessionId", matches[0]?.id ?? "");
    }
  };

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const session = sessions.find((item) => item.id === form.sessionId);
      if (!session) throw new Error(t("scheduler.sessionRequired"));
      const response = await fetch("/api/schedules", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: form.name.trim() || undefined, prompt: form.prompt.trim(), sessionId: session.id,
          kind: form.kind, timeZone: form.timeZone,
          ...(form.kind === "once" ? { dueAt: new Date(form.dueAt).toISOString() } : { cron: form.cron.trim() }),
        }),
      });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
      setForm((current) => ({ ...current, name: "", prompt: "" }));
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const setEnabled = async (job: ScheduleJob, enabled: boolean) => {
    setError(null);
    const response = await fetch(`/api/schedules/${encodeURIComponent(job.id)}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled }),
    });
    if (!response.ok) {
      const body = await response.json() as { error?: string };
      setError(body.error || `HTTP ${response.status}`);
    }
    await refresh();
  };

  const remove = async (job: ScheduleJob) => {
    if (!window.confirm(t("scheduler.confirmDelete", { name: jobLabel(job) }))) return;
    const response = await fetch(`/api/schedules/${encodeURIComponent(job.id)}`, { method: "DELETE" });
    if (!response.ok) {
      const body = await response.json() as { error?: string };
      setError(body.error || `HTTP ${response.status}`);
    }
    await refresh();
  };

  return (
    <div className="scheduler-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="scheduler-dialog" role="dialog" aria-modal="true" aria-labelledby="scheduler-title">
        <header className="scheduler-header">
          <h2 id="scheduler-title">{t("scheduler.title")}</h2>
          <button type="button" className="scheduler-close" onClick={onClose} aria-label={t("scheduler.close")}>×</button>
        </header>
        <form className="scheduler-form" onSubmit={(event) => void submit(event)}>
          <label>{t("scheduler.name")}<input name="name" value={form.name} onChange={(event) => update("name", event.target.value)} /></label>
          <label>{t("scheduler.prompt")}<textarea name="prompt" required rows={3} value={form.prompt} onChange={(event) => update("prompt", event.target.value)} /></label>
          <label>{t("scheduler.session")}
            <input
              type="search"
              value={sessionQuery}
              onChange={(event) => updateSessionQuery(event.target.value)}
              placeholder={t("i18n.search")}
              aria-label={t("i18n.search")}
              autoComplete="off"
            />
            <select name="sessionId" required value={form.sessionId} onChange={(event) => update("sessionId", event.target.value)}>
              <option value="">{t("scheduler.sessionRequired")}</option>
              {filteredSessions.map((session) => <option key={session.id} value={session.id}>{session.name || session.id}</option>)}
              {sessionQuery && filteredSessions.length === 0 && <option value="" disabled>{t("chat.noMatchingSessions")}</option>}
            </select>
          </label>
          <div className="scheduler-form-row">
            <label>{t("scheduler.kind")}<select name="kind" value={form.kind} onChange={(event) => update("kind", event.target.value as "once" | "cron")}>
              <option value="once">{t("scheduler.once")}</option><option value="cron">{t("scheduler.cron")}</option>
            </select></label>
            {form.kind === "once" ? <label>{t("scheduler.dueAt")}<input name="dueAt" type="datetime-local" required value={form.dueAt} onChange={(event) => update("dueAt", event.target.value)} /></label>
              : <label>{t("scheduler.cron")}<input name="cron" required value={form.cron} onChange={(event) => update("cron", event.target.value)} /></label>}
            <label>{t("scheduler.timeZone")}<input name="timeZone" required value={form.timeZone} onChange={(event) => update("timeZone", event.target.value)} /></label>
          </div>
          <button type="submit" className="scheduler-primary" disabled={busy || !form.prompt.trim() || !form.sessionId}>{t("scheduler.create")}</button>
        </form>
        {error && <p className="scheduler-error" role="alert">{error}</p>}
        <div className="scheduler-jobs-heading"><h3>{t("scheduler.jobs")}</h3><span>{state ? `${state.executions.filter((execution) => execution.status === "running").length} / ${state.jobs.length}` : "…"}</span></div>
        <div className="scheduler-jobs">
          {jobs.length === 0 ? <p className="scheduler-empty">{t("scheduler.empty")}</p> : jobs.map((job) => (
            <article className="scheduler-job" key={job.id}>
              <div className="scheduler-job-main"><strong>{jobLabel(job)}</strong><span>{job.kind === "once" ? job.dueAt : `${job.cron} · ${job.timeZone}`}</span><span>{sessionLabel(sessions, job.sessionId)}</span></div>
              <p className="scheduler-job-prompt">{job.prompt}</p>
              <div className="scheduler-job-meta"><span>{jobStatus(job, t)}</span><span>{job.nextRunAt ? new Date(job.nextRunAt).toLocaleString() : "—"}</span>{job.skippedCount > 0 && <span>{t("scheduler.skipped", { count: job.skippedCount })}</span>}</div>
              {job.lastError && <p className="scheduler-error">{job.lastError}</p>}
              <div className="scheduler-job-actions">{(job.kind === "cron" || (job.enabled && !job.lastStatus)) && <button type="button" onClick={() => void setEnabled(job, !job.enabled)}>{job.enabled ? t("scheduler.pause") : t("scheduler.resume")}</button>}<button type="button" className="scheduler-danger" onClick={() => void remove(job)}>{t("scheduler.delete")}</button></div>
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
