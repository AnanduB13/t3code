import { afterEach, expect, it, vi } from "vite-plus/test";
import { createVoiceTurn } from "./voiceTurn";
import { utteranceDetector, voiceDestination } from "./voiceCommands";
import { voiceSentences, voiceSpeaker } from "./voiceReply";

function setup() {
  vi.useFakeTimers();
  const sent: string[] = [];
  const turn = createVoiceTurn((text) => sent.push(text), vi.fn());
  return { sent, ...turn };
}
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("joins a question after a minute of thinking, without sending the pause cue", () => {
  const turn = setup();
  turn.hear("What is happening?");
  vi.advanceTimersByTime(800);
  turn.pause();
  turn.hear("I'm taking a lot of time to think.");
  vi.advanceTimersByTime(65_000);
  expect(turn.sent).toEqual([]);
  turn.hear("Specifically, why is the Mac slow?");
  vi.advanceTimersByTime(1600);
  expect(turn.sent).toEqual(["What is happening? Specifically, why is the Mac slow?"]);
});

it("holds even a complete shortcut until released, including during slow recognition", () => {
  const turn = setup();
  turn.hear("Wait until I say go.", false, true);
  turn.hear("Open Spotify.");
  vi.advanceTimersByTime(300_000);
  expect(turn.sent).toEqual([]);
  turn.hear("Go.");
  expect(turn.sent).toEqual(["Open Spotify."]);
});

it("recognizes a split local action without waiting for the chat timer", () => {
  const turn = setup();
  turn.hear("Can you open?");
  vi.advanceTimersByTime(61_000);
  expect(turn.sent).toEqual([]);
  turn.hear("Spotify please.");
  expect(turn.sent.map(voiceDestination)).toEqual(["Spotify"]);
});

it("waits for the name or number across pauses in a click command", () => {
  const turn = setup();
  turn.hear("Click on.");
  vi.advanceTimersByTime(3000);
  expect(turn.sent).toEqual([]);
  turn.hear("Search.");
  turn.hear("Click number.");
  turn.hear("Three.");
  expect(turn.sent).toEqual(["Click on Search.", "Click number Three."]);
});

it("discards cancelled or abandoned fragments and never submits them later", () => {
  const turn = setup();
  for (const fragment of ["Opened in the.", "From them, can you?", "I was wondering"]) {
    turn.hear(fragment);
    vi.advanceTimersByTime(125_000);
  }
  turn.hear("Quit Spotify");
  turn.hear("Never mind.");
  turn.hear("Another request");
  turn.clear();
  vi.runAllTimers();
  expect(turn.sent).toEqual([]);
});

it("holds transcriptions received while the user is already continuing", () => {
  const turn = setup();
  turn.hear("Open Spotify", false, true);
  vi.advanceTimersByTime(3000);
  expect(turn.sent).toEqual([]);
  turn.hear("and play jazz.");
  vi.advanceTimersByTime(1600);
  expect(turn.sent).toEqual(["Open Spotify and play jazz."]);
});

it("detects an interruption before the pause and chunks long speech without dropping audio", () => {
  const start = vi.fn();
  const chunks: Float32Array[] = [];
  const detect = utteranceDetector(start, (audio) => chunks.push(audio));
  const loud = new Float32Array(1600).fill(0.2);
  const quiet = new Float32Array(1600);
  detect(loud);
  expect(start).not.toHaveBeenCalled();
  detect(loud);
  expect(start).toHaveBeenCalledOnce();
  for (let i = 2; i < 650; i++) detect(loud);
  for (let i = 0; i < 4; i++) detect(quiet);
  chunks.push(detect(quiet)!);
  expect(start).toHaveBeenCalledOnce();
  expect(chunks.map((a) => a.length / 1600)).toEqual([250, 250, 155]);
});

it("speaks stable final-answer sentences once and skips code blocks", () => {
  const read = voiceSentences();
  expect(read("One", false)).toEqual([]);
  expect(read("One. Tw", false)).toEqual(["One."]);
  expect(read("One. Two", false)).toEqual([]);
  expect(read("One. Two!\n\n```\nnot speech.\n```", true)).toEqual(["Two!"]);
});

it("cancels an outstanding neural synthesis and ignores stale audio", async () => {
  const late = Promise.withResolvers<string>();
  const play = vi.fn(async () => {});
  const pause = vi.fn();
  vi.stubGlobal(
    "Audio",
    class {
      play = play;
      pause = pause;
      load = vi.fn();
      removeAttribute = vi.fn();
    },
  );
  const stream = vi.fn(async () => "fresh").mockReturnValueOnce(late.promise);
  const speaker = voiceSpeaker(stream, vi.fn(), vi.fn());
  speaker.say(["first"]);
  expect(speaker.stop()).toBe(true);
  speaker.say(["second"]);
  late.resolve("stale");
  await Promise.resolve();
  expect(play).toHaveBeenCalledOnce();
  speaker.stop();
  expect(pause).toHaveBeenCalledOnce();
});

it("lets a local model extend a pause but ignores a stale verdict", async () => {
  vi.useFakeTimers();
  const sent = vi.fn();
  const verdict = Promise.withResolvers<boolean>();
  const turn = createVoiceTurn(sent, vi.fn(), () => verdict.promise);
  turn.hear("I'm trying to decide between");
  verdict.resolve(true);
  await vi.advanceTimersByTimeAsync(65_000);
  expect(sent).not.toHaveBeenCalled();
  turn.hear("two options.");
  turn.clear();
  await vi.runAllTimersAsync();
  expect(sent).not.toHaveBeenCalled();
});

it("falls back to the normal timing when local classification is unavailable", async () => {
  vi.useFakeTimers();
  const sent = vi.fn();
  const turn = createVoiceTurn(sent, vi.fn(), async () => {
    throw new Error("unavailable");
  });
  turn.hear("Why is it doing that?");
  await vi.advanceTimersByTimeAsync(1550);
  expect(sent).toHaveBeenCalledExactlyOnceWith("Why is it doing that?");
});

it("keeps an explicit hold after a transcription failure", () => {
  const turn = setup();
  turn.hear("Wait until I say go");
  turn.hear("Open");
  turn.failed(true);
  turn.hear("Open Spotify");
  vi.advanceTimersByTime(300_000);
  expect(turn.sent).toEqual([]);
  turn.failed();
  turn.hear("Go ahead");
  expect(turn.sent).toEqual(["Open Spotify"]);
});

it("reports a neural playback failure without reverting to the system voice", async () => {
  const speak = vi.fn();
  vi.stubGlobal("window", { speechSynthesis: { speak } });
  const status = vi.fn(),
    trace = vi.fn();
  const speaker = voiceSpeaker(
    async () => {
      throw new Error("offline");
    },
    status,
    trace,
  );
  speaker.say(["Four"]);
  await Promise.resolve();
  expect(speak).not.toHaveBeenCalled();
  expect(status).toHaveBeenLastCalledWith("Check Kokoro voice");
  expect(trace).toHaveBeenCalledWith("playback.failed", "Error");
});

it("answers recognized Mac queries without waiting for the conversational timer", async () => {
  vi.useFakeTimers();
  const send = vi.fn();
  const turn = createVoiceTurn(send, vi.fn(), async () => "ready" as const);
  turn.hear("Which apps are open?");
  await Promise.resolve();
  expect(send).toHaveBeenCalledWith("Which apps are open?");
  vi.advanceTimersByTime(2000);
  expect(send).toHaveBeenCalledTimes(1);
});

it("routes Helm shortcuts and clicks locally without a model or the question timer", () => {
  vi.useFakeTimers();
  const send = vi.fn(),
    classify = vi.fn();
  const turn = createVoiceTurn(send, vi.fn(), classify);
  for (const words of [
    "Open Notes",
    "Next tab",
    "Show numbers",
    "Click three",
    "Confirm click",
    "Confirm selection.",
    "Scroll to the top",
  ]) {
    turn.hear(words);
    expect(send).toHaveBeenLastCalledWith(words);
  }
  expect(classify).not.toHaveBeenCalled();
  vi.runAllTimers();
  expect(send).toHaveBeenCalledTimes(7);
});

it("can stop the microphone while a navigation command is held and clears pending choices on cancellation", () => {
  vi.useFakeTimers();
  const send = vi.fn(),
    dismiss = vi.fn();
  const turn = createVoiceTurn(send, vi.fn(), undefined, dismiss);
  turn.hear("Never mind.");
  expect(dismiss).toHaveBeenCalledOnce();
  turn.hear("Wait until I say go");
  turn.hear("Click Search");
  turn.hear("Stop listening.");
  turn.hear("Go ahead");
  expect(send).toHaveBeenCalledExactlyOnceWith("Stop listening.");
  turn.clear();
  turn.failed();
  expect(dismiss).toHaveBeenCalledTimes(3);
});

it("keeps the first greeting through noise and interrupts only on recognized words", async () => {
  vi.useFakeTimers();
  const audio = Promise.withResolvers<string>();
  const speaker = voiceSpeaker(() => audio.promise, vi.fn(), vi.fn());
  const turn = createVoiceTurn(
    () => speaker.say(["Hi! I’m listening."]),
    vi.fn(),
    async () => "ready" as const,
    undefined,
    speaker.stop,
  );
  turn.hear("Hey, there.");
  await Promise.resolve();
  expect(speaker.busy()).toBe(true);
  turn.pause();
  turn.hear(" ");
  expect(speaker.busy()).toBe(true);
  turn.hear("Stop talking.");
  expect(speaker.busy()).toBe(false);
  audio.resolve("stale");
});

it("ignores an echo only when it overlapped actual playback", async () => {
  vi.useFakeTimers();
  let end: () => void = () => {};
  vi.stubGlobal(
    "Audio",
    class {
      onplaying?: () => void;
      onended?: () => void;
      async play() {
        this.onplaying?.();
        end = () => this.onended?.();
      }
    },
  );
  const speaker = voiceSpeaker(async () => "audio", vi.fn(), vi.fn());
  speaker.say(["Say show numbers, then click a number or stop."]);
  expect(speaker.captureEcho()("Show numbers")).toBe(false);
  await Promise.resolve();
  const echo = speaker.captureEcho();
  end();
  vi.advanceTimersByTime(1500);
  expect(echo("Show numbers.")).toBe(true);
  expect(echo("Stop.")).toBe(false);
  expect(echo("Hello")).toBe(false);
  expect(speaker.captureEcho()("Show numbers.")).toBe(false);
});

it("resumes a paused question after noise without acting on an uncertain command", () => {
  const turn = setup();
  const question =
    "Which which is a model that is being used to like generate all this, like which is the LLM model that is used to?";
  turn.hear(question);
  turn.pause();
  turn.hear("");
  vi.advanceTimersByTime(2000);
  expect(turn.sent).toEqual([question]);
  turn.hear("Quit Spotify");
  turn.pause();
  turn.hear("");
  vi.advanceTimersByTime(2000);
  expect(turn.sent).toEqual([question]);
  turn.hear("Open Spotify", false, true);
  turn.hear("");
  vi.advanceTimersByTime(2000);
  expect(turn.sent).toEqual([question]);
  turn.hear("Hello.");
  vi.advanceTimersByTime(2000);
  expect(turn.sent).toEqual([question, "Hello."]);
});
