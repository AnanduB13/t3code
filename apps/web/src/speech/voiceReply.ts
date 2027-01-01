import { readAloudText, splitReadAloudText } from "@t3tools/shared/read-aloud";
// Providers stream cumulative Markdown. Only speak stable sentence prefixes once.
export function voiceSentences() {
  let consumed = "";
  return (text: string, done: boolean) => {
    if (!text.startsWith(consumed)) return [];
    const rest = text.slice(consumed.length);
    const end = done ? rest.length : [...rest.matchAll(/[.!?。！？]\s+/gu)].at(-1);
    const length = typeof end === "number" ? end : end ? end.index + end[0].length : 0;
    if (!length) return [];
    const piece = rest.slice(0, length);
    if (!done && (piece.match(/^`{3,}|^~{3,}/gm)?.length ?? 0) % 2) return [];
    consumed += piece;
    return splitReadAloudText(readAloudText(piece, true), 300);
  };
}

function spokenWords(text: string) {
  return (
    " " +
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim() +
    " "
  );
}

export function voiceSpeaker(
  stream: (text: string, signal: AbortSignal) => Promise<string>,
  status: (value: string) => void,
  trace: (event: string, detail: string) => void,
) {
  let current: AbortController | undefined;
  let player: HTMLAudioElement | undefined;
  let spoken = "";
  let echoUntil = 0;
  function finishAudio() {
    if (echoUntil === Infinity) echoUntil = performance.now() + 600;
    player = undefined;
    current = undefined;
  }
  function stop() {
    if (!current) return false;
    trace("playback.interrupted", echoUntil === Infinity ? "speaking" : "preparing");
    current.abort();
    if (player) {
      player.pause();
      player.removeAttribute("src");
      player.load();
    }
    finishAudio();
    return true;
  }
  async function play(text: string, signal: AbortSignal) {
    const start = performance.now();
    status("Preparing voice…");
    trace("playback.request", String(text.length));
    try {
      const url = await stream(text, signal);
      if (signal.aborted) return;
      const audio = new Audio();
      player = audio;
      audio.onplaying = () => {
        if (signal.aborted || player !== audio) return;
        spoken = spokenWords(text);
        echoUntil = Infinity;
        trace("playback.playing", String(Math.round(performance.now() - start)));
        status("Speaking · listening");
      };
      audio.onended = () => {
        if (signal.aborted || player !== audio) return;
        trace("playback.ended", String(Math.round(performance.now() - start)));
        finishAudio();
        status("Listening…");
      };
      audio.onerror = () => {
        if (signal.aborted || player !== audio) return;
        trace("playback.failed", "media code " + String(audio.error?.code));
        finishAudio();
        status("Check Kokoro voice");
      };
      audio.src = url;
      await audio.play();
    } catch (error) {
      if (signal.aborted || current?.signal !== signal) return;
      trace("playback.failed", error instanceof Error ? error.name : "synthesis");
      finishAudio();
      status("Check Kokoro voice");
    }
  }
  return {
    busy: () => !!current,
    // Capture at microphone onset. Recognition can finish long after the audio ends.
    captureEcho() {
      const reference = performance.now() < echoUntil ? spoken : "";
      return (text: string) => {
        const words = spokenWords(text);
        return (
          words.trim() !== "" &&
          !/^ (?:stop|stop talking|stop speaking|cancel) $/.test(words) &&
          reference.includes(words)
        );
      };
    },
    say(chunks: string[]) {
      stop();
      const text = chunks.join(" ").trim();
      if (!text) return status("Listening…");
      current = new AbortController();
      void play(text, current.signal);
    },
    stop,
  };
}
