import type { ModelRuntime, SessionEntry } from "@earendil-works/pi-coding-agent";
import type { Api, Context, Model } from "@earendil-works/pi-ai";
import { buildTranscript, cleanSuggestions, PREDICTION_SYSTEM_PROMPT } from "./prediction";
import type { NextPromptModelOverride } from "./model-preference";

export type { NextPromptModelOverride } from "./model-preference";
export type NextPromptStatus = "idle" | "generating" | "ready" | "error";
export type GenerateStatus = "ok" | "empty" | "busy" | "stale" | "no-model" | "no-context" | "error";
export type GenerateResult = { status: GenerateStatus; suggestions?: string[]; message?: string };
export type NextPromptCommand = {
  type: "next_prompt";
  action: "generate" | "auto" | "off" | "status" | "model" | "accept";
  provider?: string;
  modelId?: string;
  index?: number;
};
export type NextPromptPublicState = {
  autoEnabled: boolean;
  status: NextPromptStatus;
  suggestions: string[];
  modelOverride: NextPromptModelOverride | undefined;
  error: string | undefined;
};

type NextPromptModelRuntime = Pick<ModelRuntime, "getModel" | "streamSimple">;

function isUnsupportedReasoning(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  // Providers name the rejected reasoning field differently (thinking_effort,
  // reasoning_effort, reasoning.effort) and word the rejection as "must be …"
  // as well as "unsupported": LiteLLM, for one, lists the allowed efforts.
  return /thinking_effort|reasoning[_ .]?effort|reasoning[^\n]*(?:unsupported|not supported|invalid)/i.test(message);
}

function lastAssistantId(entries: readonly SessionEntry[]): string | undefined {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry.type === "message" && entry.message.role === "assistant") return entry.id;
  }
  return undefined;
}

export type NextPromptServiceOptions = {
  sessionId: string;
  getEntries: () => readonly SessionEntry[];
  getCurrentModel: () => Model<Api> | undefined;
  /** The global default prediction model (Settings › General), read on each generation. */
  getDefaultModel: () => NextPromptModelOverride | undefined;
  modelRuntime: NextPromptModelRuntime;
  isIdle: () => boolean;
  publish: (state: NextPromptPublicState) => void;
};

export class NextPromptService {
  private autoEnabled = true;
  private status: NextPromptStatus = "idle";
  private suggestions: string[] = [];
  private modelOverride: NextPromptModelOverride | undefined;
  private error: string | undefined;
  private epoch = 0;
  private active: AbortController | undefined;
  private activeAssistantId: string | undefined;
  // Automatic triggers are deduplicated per assistant turn. This persists after
  // accepting a suggestion so a state read does not immediately recreate it.
  private attemptedAssistantId: string | undefined;
  private disposed = false;
  private readonly options: NextPromptServiceOptions;

  constructor(options: NextPromptServiceOptions) {
    this.options = options;
  }

  getState(): NextPromptPublicState {
    return {
      autoEnabled: this.autoEnabled,
      status: this.status,
      suggestions: [...this.suggestions],
      modelOverride: this.modelOverride ? { ...this.modelOverride } : undefined,
      error: this.error,
    };
  }

  setAuto(enabled: boolean): void {
    this.autoEnabled = enabled;
    if (!enabled) {
      this.invalidate();
      return;
    }
    this.publish();
  }

  setModel(provider?: string, modelId?: string): GenerateResult {
    if (Boolean(provider) !== Boolean(modelId)) {
      return { status: "no-model", message: "Both provider and model id are required" };
    }
    this.invalidate();
    this.modelOverride = provider && modelId ? { provider, modelId } : undefined;
    this.publish();
    return { status: "ok" };
  }

  accept(index: number): string | null {
    const suggestion = Number.isInteger(index) ? this.suggestions[index - 1] : undefined;
    if (suggestion === undefined) return null;
    this.invalidate();
    return suggestion;
  }

  invalidate(): void {
    this.epoch += 1;
    const active = this.active;
    this.active = undefined;
    this.activeAssistantId = undefined;
    active?.abort();
    this.status = "idle";
    this.suggestions = [];
    this.error = undefined;
    this.publish();
  }

  handleSettled(aborted: boolean): void {
    if (aborted || !this.autoEnabled || this.disposed || !this.options.isIdle()) return;
    this.triggerAutomatic();
  }

  /** Called when a session is opened or reconciled by the web client. */
  handleSessionOpen(): void {
    if (!this.autoEnabled || this.disposed || !this.options.isIdle()) return;
    this.triggerAutomatic();
  }

  private triggerAutomatic(): void {
    const assistantId = lastAssistantId(this.options.getEntries());
    if (this.active && this.activeAssistantId !== assistantId) this.invalidate();
    if (this.active || (assistantId !== undefined && this.attemptedAssistantId === assistantId)) return;
    void this.generate().catch(() => undefined);
  }

  dispose(): void {
    this.disposed = true;
    this.invalidate();
  }

  async generate(): Promise<GenerateResult> {
    if (this.disposed) return { status: "stale" };
    if (this.active) return { status: "busy" };

    const { model, message } = this.resolveModel();
    if (!model) return this.finish("no-model", this.epoch, message);

    const entries = this.options.getEntries();
    let lastAssistant: SessionEntry | undefined;
    for (let index = entries.length - 1; index >= 0; index -= 1) {
      const entry = entries[index];
      if (entry.type === "message" && entry.message.role === "assistant") {
        lastAssistant = entry;
        break;
      }
    }
    if (!lastAssistant || lastAssistant.type !== "message" || lastAssistant.message.role !== "assistant" || lastAssistant.message.stopReason !== "stop") {
      return this.finish("no-context", this.epoch);
    }

    const contextAssistantId = lastAssistant.id;
    const transcript = buildTranscript(entries);
    if (!transcript) return this.finish("no-context", this.epoch);

    const abort = new AbortController();
    this.attemptedAssistantId = contextAssistantId;
    const epoch = this.epoch;
    this.active = abort;
    this.activeAssistantId = contextAssistantId;
    this.status = "generating";
    this.suggestions = [];
    this.error = undefined;
    this.publish();

    const context: Context = {
      systemPrompt: PREDICTION_SYSTEM_PROMPT,
      messages: [{
        role: "user",
        content: [{ type: "text", text: `Conversation transcript:\n\n${transcript}\n\nPredict the next user message.` }],
        timestamp: Date.now(),
      }],
    };

    try {
      const request = (reasoning?: "minimal" | "low") => this.options.modelRuntime.streamSimple(model, context, {
        sessionId: this.options.sessionId,
        signal: abort.signal,
        maxTokens: 512,
        ...(reasoning ? { reasoning } : {}),
      }).result();
      let response;
      try {
        response = await request("minimal");
      } catch (error) {
        if (!isUnsupportedReasoning(error) || abort.signal.aborted) throw error;
        response = await request("low");
      }
      // Some providers report an unsupported reasoning setting as a resolved
      // AssistantMessage error rather than rejecting the stream promise.
      if (response.stopReason === "error" && isUnsupportedReasoning(response.errorMessage) && !abort.signal.aborted) {
        response = await request("low");
      }
      if (abort.signal.aborted || epoch !== this.epoch || this.disposed || !this.options.isIdle() || lastAssistantId(this.options.getEntries()) !== contextAssistantId) {
        return this.finish("stale", epoch);
      }
      if (response.stopReason === "aborted") return this.finish("stale", epoch);
      if (response.stopReason === "error") {
        return this.finish("error", epoch, response.errorMessage ?? "Prediction provider failed");
      }
      if (response.stopReason !== "stop") return this.finish("empty", epoch);

      const raw = response.content
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("\n");
      const suggestions = cleanSuggestions(raw);
      if (suggestions.length === 0) return this.finish("empty", epoch);
      if (epoch === this.epoch) {
        this.suggestions = suggestions;
        this.status = "ready";
        this.error = undefined;
        this.publish();
      }
      return { status: "ok", suggestions };
    } catch (error) {
      if (abort.signal.aborted || epoch !== this.epoch || this.disposed) return this.finish("stale", epoch);
      return this.finish("error", epoch, error instanceof Error ? error.message : String(error));
    } finally {
      if (this.active === abort) {
        this.active = undefined;
        this.activeAssistantId = undefined;
      }
    }
  }

  /**
   * Session override, then the global default setting, then the session's
   * model. A configured model the runtime cannot resolve (removed provider or
   * model, signed-out provider) falls back to the next choice instead of
   * killing suggestions; only a missing session model reports no-model.
   */
  private resolveModel(): { model?: Model<Api>; message?: string } {
    const configured = [this.modelOverride, this.options.getDefaultModel()].filter(
      (candidate): candidate is NextPromptModelOverride => candidate !== undefined,
    );
    for (const candidate of configured) {
      try {
        const model = this.options.modelRuntime.getModel(candidate.provider, candidate.modelId);
        if (model) return { model };
      } catch {
        // Stale saved model: try the next choice.
      }
    }
    try {
      const model = this.options.getCurrentModel();
      return model ? { model } : { message: "No prediction model is available" };
    } catch (error) {
      return { message: error instanceof Error ? error.message : String(error) };
    }
  }

  private finish(status: Exclude<GenerateStatus, "ok" | "busy">, epoch: number, message?: string): GenerateResult {
    if (epoch === this.epoch && !this.disposed) {
      this.status = status === "error" ? "error" : "idle";
      this.suggestions = [];
      this.error = status === "error" ? message ?? "Prediction failed" : undefined;
      this.publish();
    }
    return message === undefined ? { status } : { status, message };
  }

  private publish(): void {
    this.options.publish(this.getState());
  }
}
