import { it, expect } from "vite-plus/test";
import {
  utteranceDetector,
  voiceDestination,
  voiceShortcutSession,
  voiceWindowMove,
} from "./voiceCommands";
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

it("understands polite requests without accepting additional actions", () => {
  expect(voiceDestination("Can you open Spotify please?")).toBe("Spotify");
  expect(voiceDestination("Could you please open WhatsApp?")).toBe("WhatsApp");
  expect(voiceDestination("Please, close Spotify.")).toBe("quit-spotify");
  expect(voiceDestination("Can you please not close Spotify?")).toBeUndefined();
});

it.each([
  ["Move WhatsApp to the monitor that I'm using currently.", "whatsapp", "current"],
  ["Could you move WhatsApp to the monitor I’m currently using?", "whatsapp", "current"],
  ["Please bring the WhatsApp window here", "whatsapp", "current"],
  ["Move WhatsApp to this screen", "whatsapp", "current"],
  ["Move Discord to my other monitor please.", "discord", "other"],
  ["Send Safari to my Mac display", "safari", "builtin"],
  ["Move Google Chrome to the external display", "google chrome", "external"],
  ["Move Finder to the main screen", "finder", "main"],
])("targets one window for %s", (phrase, app, display) => {
  expect(voiceWindowMove(phrase)).toMatchObject({ app, display });
});

it("leaves negated, incomplete and compound requests alone", () => {
  for (const phrase of [
    "Don’t move Spotify here",
    "Move WhatsApp",
    "Move it to a folder",
    "Move WhatsApp here and open Gmail",
    "Move Finder and WhatsApp here",
  ]) {
    expect(voiceWindowMove(phrase)).toBeUndefined();
  }
});

it("joins only an immediate, known app after a spoken pause", () => {
  const hear = voiceShortcutSession();
  expect(hear("Can you open?", 100)).toEqual({ askForApp: true });
  expect(hear("Spotify please.", 1500)).toEqual({ destination: "Spotify" });
  expect(hear("Spotify", 2000)).toEqual({ destination: undefined });
  hear("Open", 3000);
  expect(hear("WhatsApp", 9000)).toEqual({ destination: undefined });
  hear("Open", 10000);
  expect(hear("my last conversation", 11000)).toEqual({ destination: undefined });
});

it.each([
  ["Bring what’s up to my monitor", "whatsapp", "current", "keep", true],
  ["Bring WhatsApp here", "whatsapp", "current", "keep", true],
  ["Move WhatsApp here", "whatsapp", "current", "keep", false],
  ["Move WhatsApp here and bring it to the front", "whatsapp", "current", "keep", true],
  ["Bring Spotify to the front", "spotify", "same", "keep", true],
  ["Bring Discord to this screen and maximize it", "discord", "current", "maximize", true],
  ["Put Safari on the left half of my external monitor", "safari", "external", "left", false],
  ["Snap Terminal right", "terminal", "same", "right", false],
  ["Maximize Mail", "mail", "same", "maximize", false],
  ["Minimize Finder", "finder", "same", "minimize", false],
  ["Restore WhatsApp", "whatsapp", "same", "keep", true],
])("combines placement and focus for %s", (request, app, display, layout, front) => {
  expect(voiceWindowMove(String(request))).toEqual({ app, display, layout, front });
});
