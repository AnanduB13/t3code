import {
  downloadSpeechSynthesisModel,
  getSpeechSynthesisModels,
  prepareSpeechSynthesis,
  startSpeechSynthesis,
} from "@t3tools/client-runtime/voice-input";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { localEnvironmentIdAtom } from "../state/primaryEnvironment";
import { readPreparedConnection } from "../state/session";
import { runEnvironmentSpeech } from "./runEnvironmentSpeech";

const model = "kokoro-82m";
const voice = "af_heart";

// Never send spoken replies to whichever remote environment happens to own the active chat.
async function prepare() {
  const id = appAtomRegistry.get(localEnvironmentIdAtom);
  const connection = id && readPreparedConnection(id);
  if (!connection || id !== (await window.desktopBridge?.getHostEnvironmentId?.()))
    throw new Error("Mac disconnected");
  const catalog = await runEnvironmentSpeech(getSpeechSynthesisModels(connection, "local"));
  const install = catalog.models.find((item) => item.id === model)?.install;
  if (!install || catalog.error) throw new Error("Kokoro unavailable");
  if (install.state !== "installed")
    await runEnvironmentSpeech(downloadSpeechSynthesisModel(connection, model));
  await runEnvironmentSpeech(prepareSpeechSynthesis(connection, model));
  return connection;
}

export function macVoiceStream(trace: (event: string, detail: string) => void) {
  let ready: ReturnType<typeof prepare> | undefined;
  function warm() {
    trace("voice.prepare", "kokoro-82m/af_heart");
    ready = prepare();
    void ready.then(
      () => trace("voice.ready", voice),
      () => {
        ready = undefined;
        trace("voice.prepare_failed", voice);
      },
    );
  }
  warm();
  return async (text: string, signal: AbortSignal) => {
    if (!ready) warm();
    const connection = await ready;
    signal.throwIfAborted();
    if (!connection) throw new Error("Kokoro unavailable");
    const { url } = await runEnvironmentSpeech(
      startSpeechSynthesis(connection, "local", { text, model, voice, language: "en", speed: 1 }),
      { signal },
    );
    return url;
  };
}
