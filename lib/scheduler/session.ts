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

/** Submits work to the selected existing session and waits for that prompt's completion. */
export class SchedulerSessionAdapter implements SchedulerAdapter {
  private readonly getSession: NonNullable<SchedulerSessionAdapterOptions["getSession"]>;
  private readonly startSession: StartSession;
  private readonly resolvePath: NonNullable<SchedulerSessionAdapterOptions["resolvePath"]>;
  private readonly registerLiveness: NonNullable<SchedulerSessionAdapterOptions["registerLiveness"]>;
  private readonly active = new Map<string, { reject: (error: Error) => void; release: () => void }>();
  private disposed = false;

  constructor(options: SchedulerSessionAdapterOptions = {}) {
    this.getSession = options.getSession ?? getRpcSession;
    this.startSession = options.startSession ?? (startRpcSession as StartSession);
    this.resolvePath = options.resolvePath ?? resolveSessionPath;
    this.registerLiveness = options.registerLiveness ?? registerSessionLivenessProvider;
  }

  async submit(job: ScheduleJob, execution: ScheduleExecution): Promise<{ sessionId: string }> {
    if (this.disposed) throw new Error("Scheduler is stopped");
    let wrapper = this.getSession(job.sessionId);
    if (!wrapper) {
      const sessionFile = await this.resolvePath(job.sessionId);
      if (!sessionFile) throw new Error(`Session not found: ${job.sessionId}`);
      const initialModel = job.modelProvider && job.modelId
        ? { provider: job.modelProvider, modelId: job.modelId }
        : undefined;
      wrapper = (await this.startSession(job.sessionId, sessionFile, job.cwd, {
        allowInitialModelFallback: false,
        ...(initialModel ? { initialModel } : {}),
      })).session;
    } else if (job.modelProvider && job.modelId) {
      await wrapper.send({
        type: "set_model",
        provider: job.modelProvider,
        modelId: job.modelId,
      });
    }

    const ownedWrapper = wrapper;
    let active = true;
    const release = this.registerLiveness({
      name: `scheduler:${execution.id}`,
      sessionId: ownedWrapper.sessionId,
      ...(ownedWrapper.sessionFile ? { sessionFile: ownedWrapper.sessionFile } : {}),
      isActive: () => active,
    });
    return await new Promise<{ sessionId: string }>((resolve, reject) => {
      let finished = false;
      let promptFinished = false;
      let unsubscribe = () => {};
      const finish = (error?: Error) => {
        if (finished) return;
        finished = true;
        active = false;
        unsubscribe();
        release();
        this.active.delete(execution.id);
        if (error) reject(error);
        else resolve({ sessionId: ownedWrapper.sessionId });
      };
      this.active.set(execution.id, {
        reject: (error) => finish(error),
        release: () => { active = false; release(); },
      });
      unsubscribe = ownedWrapper.onEvent((event) => {
        if (event.type === "prompt_error") {
          finish(new Error(event.errorMessage));
        } else if (event.type === "prompt_done") {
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
      void Promise.resolve()
        .then(() => ownedWrapper.send({ type: "prompt", message: job.prompt }))
        .catch((error: unknown) => finish(error instanceof Error ? error : new Error(String(error))));
    });
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    for (const { reject } of [...this.active.values()]) {
      reject(new Error("Scheduler stopped before the scheduled prompt settled"));
    }
    this.active.clear();
  }
}
