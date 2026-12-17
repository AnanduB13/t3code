const models = {
  apple: "Apple Intelligence",
  "gpt-6.1-terra": "GPT 6.1 Terra",
  "gpt-6.2-sol": "GPT 6.2 Sol",
  "gpt-6.3-astra": "GPT 6.3 Astra",
} as const;
export type VoiceModel = keyof typeof models;

function modelName(name: string): VoiceModel | undefined {
  const key = name
    .replace(/^(?:the |openai |g[. ]?p[. ]?t[ -]?|chatgpt )+/, "")
    .replace(/(?: model| please)$/, "")
    .replace(/six point one/g, "6.1")
    .replace(/[^a-z0-9]/g, "");
  if (/^(?:61)?(?:terra|tera|tara|terror)$/.test(key)) return "gpt-6.1-terra";
  if (/^(?:62)?(?:sol|soul)$/.test(key)) return "gpt-6.2-sol";
  if (/^(?:63)?astra$/.test(key)) return "gpt-6.3-astra";
  if (/^(?:apple|appleintelligence|local|offline|ondevice)$/.test(key)) return "apple";
}

export function voiceIntent(text: string, choosing = false) {
  const phrase = text
    .toLowerCase()
    .replace(/[?!.,]+$/, "")
    .replace(/[,]/g, "")
    .trim()
    .replace(/^(?:(?:can|could|would|will) you |please |i want you to |let['’]s )+/, "")
    .replace(/ please$/, "");
  if (/^(?:start|enable|stop|disable) voice logging$/.test(phrase))
    return { kind: "logging", enabled: /^(start|enable)/.test(phrase) } as const;
  if (
    /\b(?:apps?|applications?|programs?)\b/.test(phrase) &&
    /\b(?:open(?:ed)?|running|active|launched)\b/.test(phrase) &&
    /^(?:what|which|how many|list|show|tell|find|see|check|name|give|read|do |are |is )/.test(
      phrase,
    )
  )
    return { kind: "apps" } as const;
  const change =
    /^(?:change|switch|use|set|select|go to|swap)(?: (?:my|our|the|your|its|this|current))?(?: (?:voice|ai|language))?(?: (?:models?|llm))?(?: (?:over )?to)?(?: (.+))?$/.exec(
      phrase,
    );
  const requested = modelName(change?.[1] ?? phrase);
  if (requested && (change || choosing || /^(?:gpt|6\.|six point)/.test(phrase)))
    return { kind: "switch", model: requested } as const;
  if (change && /\b(?:models?|llm|gpt)\b/.test(phrase))
    return { kind: change[1] ? "unknown" : "choose" } as const;
  if (
    /\b(?:models?|llm)\b/.test(phrase) &&
    /^(?:what|which|tell|show|check|identify|are|do|list|name)/.test(phrase)
  )
    return { kind: /\bmodels\b/.test(phrase) ? "choose" : "identity" } as const;
  if (
    /^(?:who are you|what are you|what are you running on|are you (?:gpt|chatgpt|apple)\b.*)$/.test(
      phrase,
    )
  )
    return { kind: "identity" } as const;
  return { kind: "question" } as const;
}

export interface VoiceEvent {
  session: string;
  turn: number;
  event: string;
  model: VoiceModel;
  detail?: string;
  request?: string;
  reply?: string;
  route?: string;
  elapsedMs?: number;
}

interface VoiceServices {
  answer(model: VoiceModel, prompt: string, signal: AbortSignal): Promise<string>;
  apps(): Promise<string>;
  record(entry: VoiceEvent): Promise<void>;
  logFailed?(): void;
}

// A panel owns one conversation. Model changes, mute and stop are context boundaries.
export function voiceSession(services: VoiceServices) {
  let model: VoiceModel = "apple";
  let choosing = false;
  let logging = true;
  let session = String(performance.timeOrigin + performance.now());
  let turn = 0;
  function trace(
    event: string,
    detail = "",
    fields: Pick<VoiceEvent, "request" | "reply" | "route" | "elapsedMs"> = {},
  ) {
    if (!logging) return;
    if (event === "speech.started") turn++;
    const active = session;
    void services.record({ session, turn, event, model, detail, ...fields }).catch(() => {
      if (session !== active || !logging) return;
      logging = false;
      services.logFailed?.();
    });
  }
  let history = "";
  let pending: AbortController | undefined;
  function interrupt() {
    if (pending) trace("answer.interrupted");
    pending?.abort();
    pending = undefined;
  }
  function reset(end = true) {
    interrupt();
    history = "";
    choosing = false;
    if (end) {
      session = String(performance.timeOrigin + performance.now());
      turn = 0;
      logging = true;
    }
    model = "apple";
  }
  async function ask(request: string) {
    interrupt();
    const start = performance.now();
    const controller = new AbortController();
    pending = controller;
    const { signal } = controller;
    const intent = voiceIntent(request, choosing);
    trace("answer.request", "", { request, route: intent.kind });
    choosing = intent.kind === "choose" || intent.kind === "unknown";
    const respond = async () => {
      switch (intent.kind) {
        case "logging":
          if (!intent.enabled) trace("logging.stopped");
          logging = intent.enabled;
          return logging ? "Voice logging is on for this session." : "Voice logging is off.";
        case "identity":
          return "Voice is using " + models[model] + ".";
        case "unknown":
        case "choose":
          return (
            (intent.kind === "unknown" ? "I don't recognize that model. " : "") +
            "Which voice model? Apple Intelligence, GPT 6.1 Terra, 6.2 Sol, or 6.3 Astra?"
          );
        case "apps":
          return (await services.apps()) || "I couldn't read the running apps on this Mac.";
        case "switch": {
          if (model === intent.model) return "Voice is already using " + models[model] + ".";
          const ready = await services.answer(intent.model, "Reply only with Ready.", signal);
          if (!ready || signal.aborted)
            return (
              "I couldn't connect to " +
              models[intent.model] +
              ". Voice is still using " +
              models[model] +
              "."
            );
          model = intent.model;
          history = "";
          return (
            "Voice switched to " +
            models[model] +
            (model === "apple" ? " on this Mac." : ". Questions now go to OpenAI.")
          );
        }
        case "question": {
          const current = "User: " + request;
          if (current.length > 1600) return "Please split that into shorter questions.";
          const prompt =
            history.slice(Math.max(0, history.length + current.length - 1600)) + current;
          const answer = await services.answer(model, prompt, signal);
          if (!answer) return "I couldn't get an answer from " + models[model] + ".";
          if (!signal.aborted) history = (prompt + "\nAssistant: " + answer + "\n").slice(-1600);
          return answer;
        }
      }
    };
    const reply = await respond().catch((error) => {
      if (!signal.aborted) trace("answer.failed", error instanceof Error ? error.name : "unknown");
      if (intent.kind === "switch")
        return "I couldn't switch. Voice is still using " + models[model] + ".";
      return "I couldn't complete that request.";
    });
    if (signal.aborted) return "";
    pending = undefined;
    trace("answer.result", "", {
      request,
      reply,
      route: intent.kind,
      elapsedMs: Math.round(performance.now() - start),
    });
    return reply;
  }
  return { ask, interrupt, reset, trace };
}
