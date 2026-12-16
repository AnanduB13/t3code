const shortcuts = new Map([
  ["spotify", "Spotify"],
  ["discord", "Discord"],
  ["whatsapp", "WhatsApp"],
  ["whats app", "WhatsApp"],
  ["finder", "Finder"],
  ["settings", "System Settings"],
  ["system settings", "System Settings"],
  ["safari", "Safari"],
  ["gmail", "gmail"],
  ["g mail", "gmail"],
  ["youtube", "youtube"],
]);
function normalizeRequest(text: string) {
  return text
    .trim()
    .toLowerCase()
    .replace(/[.!?]+$/, "")
    .replace(/\s+/g, " ")
    .replace(/^(?:(?:can|could|would) you |please,? ){1,2}/, "")
    .replace(/,? please$/, "");
}

// Apple Speech can split “Can you open … Spotify please?” at a pause.
// Only complete a known local shortcut, never append speech to an agent request.
export function voiceShortcutSession() {
  let openUntil = 0;
  return (text: string, now: number) => {
    const command = normalizeRequest(text);
    const awaitingApp = now < openUntil;
    openUntil = 0;
    if (/^(?:open|launch|switch to|go to)$/.test(command)) {
      openUntil = now + 5000;
      return { askForApp: true } as const;
    }
    return {
      destination: voiceDestination(text) ?? (awaitingApp ? shortcuts.get(command) : undefined),
    };
  };
}

export function voiceWindowMove(text: string) {
  const command = normalizeRequest(text);
  const prefix = /^(?:move|bring|send|put|shift) (?:the )?/.exec(command);
  if (!prefix) return;
  const target =
    / (?:over )?(?:(?:on|onto|to) )?(here|(?:(?:the|my) )?(?:this|current|other|second|main|primary|external|built[- ]in|mac|macbook|laptop) (?:monitor|display|screen)|(?:the |my )?(?:monitor|display|screen) (?:that )?i(?: am|['’]m) (?:currently )?(?:using|on)(?: (?:currently|right now))?)$/.exec(
      command,
    );
  if (!target) return;
  const app = command.slice(prefix[0].length, target.index).replace(/ window$/, "");
  if (
    !/^[\p{L}\p{N}][\p{L}\p{N} '’+.-]{0,59}$/u.test(app) ||
    /\b(?:and|then|or|from|to|on)\b/.test(app)
  )
    return;
  const display = target[1]!;
  if (/\b(?:other|second)\b/.test(display)) return { app, display: "other" } as const;
  if (/\b(?:main|primary)\b/.test(display)) return { app, display: "main" } as const;
  if (/\bexternal\b/.test(display)) return { app, display: "external" } as const;
  if (/\b(?:built|mac|macbook|laptop)\b/.test(display)) return { app, display: "builtin" } as const;
  return { app, display: "current" } as const;
}

export function voiceDestination(text: string) {
  const command = normalizeRequest(text);
  if (/^(quit|exit|close) spotify$/.test(command)) return "quit-spotify";
  // Apple Speech can transcribe "write a mail" this way. Only open an empty draft.
  if (
    command === "ride a mail" ||
    /^(write|compose|draft) (a |an )?(new )?(mail|email|e-mail)$/.test(command)
  )
    return "compose";
  return shortcuts.get(/^(?:open|launch|go to|switch to) (.+)$/.exec(command)?.[1] ?? "");
}

// Input is the existing T3 worklet's 100 ms mono PCM frames.
export function utteranceDetector() {
  let frames: Float32Array[] = [];
  let quiet = 0,
    voiced = 0,
    overflow = false;
  return (frame: Float32Array) => {
    let energy = 0;
    for (const sample of frame) energy += sample * sample;
    if (energy / frame.length > 0.0001) {
      quiet = 0;
      voiced++;
    } else quiet++;
    if (!voiced) {
      frames = [frame];
      return;
    }
    if (frames.length >= 300) overflow = true;
    if (!overflow) frames.push(frame);
    if (quiet < 5) return;
    const audio =
      voiced >= 2 && !overflow ? new Float32Array(frames.length * frame.length) : undefined;
    frames.forEach((part, index) => audio?.set(part, index * frame.length));
    frames = [];
    quiet = 0;
    voiced = 0;
    overflow = false;
    return audio;
  };
}
