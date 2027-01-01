import { expect, it, vi } from "vite-plus/test";
import { voiceSession, voiceIntent, type VoiceModel } from "./voiceSession.ts";

function setup() {
  const apps = vi.fn(async () => "Finder, Safari.");
  const answer = vi.fn(async (_model: VoiceModel, _prompt: string) => "Four");
  const record = vi.fn(async () => {});
  return { ...voiceSession({ apps, answer, record }), apps, answer, record };
}

it("routes the five reported requests without letting a model guess Mac state or identity", async () => {
  const s = setup();
  expect(await s.ask("Change your model.")).toContain("Which language model");
  expect(await s.ask("Which model are you?")).toContain("Apple Intelligence");
  expect(await s.ask("Change the model to 6.1 Terra.")).toContain("switched to GPT 6.1 Terra");
  expect(await s.ask("Find out what our applications have opened.")).toBe("Finder, Safari.");
  expect(await s.ask("Can you see what all applications are opened?")).toBe("Finder, Safari.");
  expect(s.apps).toHaveBeenCalledTimes(2);
  expect(s.answer).toHaveBeenCalledTimes(1);
  expect(await s.ask("What model are you using?")).toContain("GPT 6.1 Terra");
  await s.ask("What is two plus two?");
  expect(s.answer).toHaveBeenLastCalledWith(
    "gpt-6.1-terra",
    "User: What is two plus two?",
    expect.anything(),
  );
  expect(s.record).toHaveBeenCalledWith(
    expect.objectContaining({ event: "answer.result", model: "gpt-6.1-terra", reply: "Four" }),
  );
});

it("keeps history within a model and resets to local on mute or stop", async () => {
  const s = setup();
  await s.ask("Two plus two?");
  await s.ask("Double it");
  expect(s.answer.mock.calls[1]?.[1]).toContain("Assistant: Four\nUser: Double it");
  await s.ask("Change models");
  await s.ask("Terra");
  await s.ask("What is gravity?");
  expect(s.answer).toHaveBeenLastCalledWith(
    "gpt-6.1-terra",
    "User: What is gravity?",
    expect.anything(),
  );
  s.reset();
  await s.ask("What is gravity?");
  expect(s.answer).toHaveBeenLastCalledWith("apple", "User: What is gravity?", expect.anything());
});

it("never confirms a failed or interrupted switch", async () => {
  const s = setup();
  s.answer.mockResolvedValueOnce("");
  expect(await s.ask("Switch to GPT 6.1 Terra")).toContain("still using Apple");
  const pending = s.ask("Use 6.1 Tara");
  s.interrupt();
  expect(await pending).toBe("");
  expect(await s.ask("What model are you?")).toContain("Apple");
});

it("logs automatically, honors opt-out through mute, and resumes in a new panel", async () => {
  const s = setup();
  s.trace("speech.started");
  await s.ask("List running apps");
  expect(s.record).toHaveBeenLastCalledWith(
    expect.objectContaining({ turn: 1, route: "apps", reply: "Finder, Safari." }),
  );
  await s.ask("Stop voice logging");
  s.record.mockClear();
  s.reset(false);
  s.trace("speech.transcript", "private");
  await s.ask("Who are you?");
  expect(s.record).not.toHaveBeenCalled();
  s.reset();
  await s.ask("Who are you?");
  expect(s.record).toHaveBeenCalled();
});

it("recognizes dictation variants without switching on a discussion or negation", () => {
  for (const text of [
    "Switch your model to GPT-6.1 Terra",
    "Change model to six point one Terra",
    "Use GPT 6.1 Tera",
  ])
    expect(voiceIntent(text)).toEqual({ kind: "switch", model: "gpt-6.1-terra" });
  for (const text of [
    "Don't switch to Terra",
    "Explain GPT 6.1 Terra",
    "Can you use a spreadsheet?",
  ])
    expect(voiceIntent(text).kind).toBe("question");
});

it("explains local navigation by voice without sending a question to the selected model", async () => {
  const s = setup();
  await s.ask("Switch to GPT 6.1 Terra");
  s.answer.mockClear();
  expect(await s.ask("What can I say?")).toContain("show numbers");
  expect(s.answer).not.toHaveBeenCalled();
});

it("answers greetings and distinguishes speech, voice and the current language model", async () => {
  const s = setup();
  expect(await s.ask("Hey, there.")).toContain("listening");
  expect(await s.ask("Hello.")).toContain("listening");
  for (const question of [
    "What is the worst model that you're using right now?",
    "How is the Apple intelligence sports this good?",
    "How is Apple Intelligence responding this well, or is the voice this good?",
    "Which is the LLM model, like, of AI, which model is being used underneath this?",
  ]) {
    const answer = await s.ask(question);
    expect(answer).toContain("Foundation Models");
    expect(answer).toContain("Kokoro 82M");
    expect(answer).toContain("Apple Speech");
  }
  expect(s.answer).not.toHaveBeenCalled();
  await s.ask("Use 6.1 Terra");
  const reply = await s.ask("Which voice model do you use?");
  expect(reply).toContain("GPT 6.1 Terra");
  expect(reply).toContain("Kokoro");
  expect(reply).not.toContain("Foundation Models");
  expect(voiceIntent("How is the Apple intelligence sports this good?").kind).toBe("question");
  expect(voiceIntent("What's the sports score?").kind).toBe("question");
});

it("handles a false start and explains Accessibility without inventing Mac state", async () => {
  const s = setup();
  expect(await s.ask("Yeah, which of which of our applications are there open right now?")).toBe(
    "Finder, Safari.",
  );
  expect(await s.ask("What accessibility do you need to be in here?")).toContain(
    "Privacy and Security",
  );
  expect(s.answer).not.toHaveBeenCalled();
  s.answer.mockResolvedValueOnce("Assistant: Four");
  expect(await s.ask("What is two plus two?")).toBe("Four");
});
