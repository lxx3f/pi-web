import { getRpcSession, startRpcSession } from "../rpc-manager";
import { resolveSessionPath } from "../session-reader";
import { registerSessionLivenessProvider } from "../session-liveness";
import type { AgentSessionWrapper } from "../agent-session-wrapper";
import type { ScheduleExecution, ScheduleJob, SchedulerAdapter } from "./types";

type Wrapper = Pick<AgentSessionWrapper, "sessionId" | "sessionFile" | "onEvent" | "send">;
type StartOptions = {
  initialModel?: { provider: string; modelId: string };
  allowInitialModelFallback?: boolean;
};
type StartSession = (
  sessionId: string,
  sessionFile: string,
  cwd: string | undefined,
  options: StartOptions,
) => Promise<{ session: Wrapper; realSessionId: string }>;

type SchedulerSessionAdapterOptions = {
  getSession?: (sessionId: string) => Wrapper | undefined;
  startSession?: StartSession;
  resolvePath?: (sessionId: string) => Promise<string | null>;
  registerLiveness?: (provider: {
    name: string;
    sessionId: string;
    sessionFile?: string;
    isActive: () => boolean;
  }) => () => void;
};

type ActiveSubmission = {
  reject: (error: Error) => void;
  cancel: () => boolean;
};

class SchedulerCancelledError extends Error {
  constructor() {
    super("Scheduled prompt was cancelled before submission");
    this.name = "SchedulerCancelledError";
  }
}

/** Submits work to the selected existing session and waits for that prompt's completion. */
export class SchedulerSessionAdapter implements SchedulerAdapter {
  private readonly getSession: NonNullable<SchedulerSessionAdapterOptions["getSession"]>;
  private readonly startSession: StartSession;
  private readonly resolvePath: NonNullable<SchedulerSessionAdapterOptions["resolvePath"]>;
  private readonly registerLiveness: NonNullable<SchedulerSessionAdapterOptions["registerLiveness"]>;
  private readonly active = new Map<string, ActiveSubmission>();
  private disposed = false;

  constructor(options: SchedulerSessionAdapterOptions = {}) {
    this.getSession = options.getSession ?? getRpcSession;
    this.startSession = options.startSession ?? (startRpcSession as StartSession);
    this.resolvePath = options.resolvePath ?? resolveSessionPath;
    this.registerLiveness = options.registerLiveness ?? registerSessionLivenessProvider;
  }

  submit(job: ScheduleJob, execution: ScheduleExecution): Promise<{ sessionId: string }> {
    if (this.disposed) return Promise.reject(new Error("Scheduler is stopped"));

    let finished = false;
    let cancelled = false;
    let sent = false;
    let promptFinished = false;
    let unsubscribe = () => {};
    let releaseLiveness = () => {};
    let resolvePromise!: (result: { sessionId: string }) => void;
    let rejectPromise!: (error: Error) => void;
    const promise = new Promise<{ sessionId: string }>((resolve, reject) => {
      resolvePromise = resolve;
      rejectPromise = reject;
    });

    const finish = (error?: Error) => {
      if (finished) return;
      finished = true;
      unsubscribe();
      releaseLiveness();
      this.active.delete(execution.id);
      if (error) rejectPromise(error);
      else resolvePromise({ sessionId: job.sessionId });
    };
    const cancel = () => {
      // Once prompt admission starts, the existing session owns the prompt and
      // pause/delete cannot withdraw it. Before that point cancellation is safe.
      if (finished || sent) return false;
      cancelled = true;
      finish(new SchedulerCancelledError());
      return true;
    };

    // Register before the first await: idle eviction must not win while a
    // stored session is being resolved or reopened.
    releaseLiveness = this.registerLiveness({
      name: `scheduler:${execution.id}`,
      sessionId: job.sessionId,
      isActive: () => !finished,
    });
    this.active.set(execution.id, { reject: finish, cancel });

    void (async () => {
      try {
        let wrapper = this.getSession(job.sessionId);
        if (!wrapper) {
          const sessionFile = await this.resolvePath(job.sessionId);
          if (cancelled || finished) return;
          if (!sessionFile) throw new Error(`Session not found: ${job.sessionId}`);
          // initialModel is ignored by startRpcSession for persisted sessions;
          // apply an override explicitly below for both live and reopened ones.
          wrapper = (await this.startSession(job.sessionId, sessionFile, job.cwd, {
            allowInitialModelFallback: false,
          })).session;
        }
        if (cancelled || finished) return;

        if (job.modelProvider && job.modelId) {
          await wrapper.send({ type: "set_model", provider: job.modelProvider, modelId: job.modelId });
        }
        if (cancelled || finished) return;

        unsubscribe = wrapper.onEvent((event) => {
          if (event.type === "prompt_error" && event.promptId === execution.id) {
            finish(new Error(event.errorMessage));
          } else if (event.type === "prompt_done" && event.promptId === execution.id) {
            if (event.aborted) finish(new Error("Scheduled prompt was aborted"));
            else if (event.subagentsActive) promptFinished = true;
            else finish();
          } else if (event.type === "agent_settled" && promptFinished && !event.subagentsActive) {
            if (event.aborted) finish(new Error("Scheduled prompt was aborted"));
            else finish();
          } else if (event.type === "session_ended") {
            finish(new Error("Session ended before the scheduled prompt settled"));
          }
        });
        if (cancelled || finished) return;

        sent = true;
        await wrapper.send({ type: "prompt", message: job.prompt, promptId: execution.id });
      } catch (error) {
        finish(error instanceof Error ? error : new Error(String(error)));
      }
    })();

    return promise;
  }

  cancel(executionId: string): boolean {
    return this.active.get(executionId)?.cancel() ?? false;
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    for (const { reject } of [...this.active.values()]) {
      reject(new Error("Scheduler stopped before the scheduled prompt settled"));
    }
    this.active.clear();
  }
}
