import { it, expect } from "vite-plus/test";
import { utteranceDetector, voiceDestination } from "./voiceCommands";
it("only opens complete shortcuts", () => {
  expect(voiceDestination("Open Spotify.")).toBe("Spotify");
  expect(voiceDestination("Quit Spotify.")).toBe("quit-spotify");
  expect(voiceDestination("Close Spotify")).toBe("quit-spotify");
  expect(voiceDestination("Do not quit Spotify")).toBeUndefined();
  expect(voiceDestination("Quit Spotify and reopen it")).toBeUndefined();
  expect(voiceDestination("Go to Gmail")).toBe("gmail");
  expect(voiceDestination("Write a mail")).toBe("compose");
  expect(voiceDestination("Ride a mail.")).toBe("compose");
  expect(voiceDestination("Write a new email.")).toBe("compose");
  expect(voiceDestination("Ride a mail truck")).toBeUndefined();
  expect(voiceDestination("Write a mail to Chris")).toBeUndefined();
  expect(voiceDestination("Open Spotify and play jazz")).toBeUndefined();
  expect(voiceDestination("Do not open Spotify")).toBeUndefined();
});
it("waits for a pause and ignores noise", () => {
  const push = utteranceDetector(),
    speech = new Float32Array(1600).fill(0.1),
    silence = new Float32Array(1600);
  for (const frame of [
    speech,
    silence,
    silence,
    silence,
    silence,
    silence,
    speech,
    speech,
    silence,
    silence,
    silence,
    silence,
  ])
    expect(push(frame)).toBeUndefined();
  expect(push(silence)?.length).toBeGreaterThan(0);
  expect(push(silence)).toBeUndefined();
});
