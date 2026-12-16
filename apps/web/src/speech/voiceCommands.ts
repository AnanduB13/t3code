import type { ComputerWindowPlacement } from "@t3tools/contracts";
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

function displayFor(words: string): ComputerWindowPlacement["display"] {
  if (/\b(?:other|second)\b/.test(words)) return "other";
  if (/\b(?:main|primary)\b/.test(words)) return "main";
  if (/\bexternal\b/.test(words)) return "external";
  if (/\b(?:built|mac|macbook|laptop)\b/.test(words)) return "builtin";
  return "current";
}

// Parse the verb, destination and layout independently so they compose across apps.
export function voiceWindowMove(text: string) {
  const command = normalizeRequest(text);
  const prefix =
    /^(move|bring|send|put|shift|focus|restore|minimi[sz]e|maximi[sz]e|cent(?:er|re)|tile|snap) (?:the )?/.exec(
      command,
    );
  if (!prefix) return;
  const verb = prefix[1]!;
  let rest = command.slice(prefix[0].length);
  let front = /^(bring|focus|restore)$/.test(verb);
  let layout: ComputerWindowPlacement["layout"] = "keep";
  if (/^maximi/.test(verb)) layout = "maximize";
  if (/^minimi/.test(verb)) layout = "minimize";
  if (/^cent/.test(verb)) layout = "center";
  const focusSuffix = / (?:and bring it )?(?:to |in )?(?:the )?(?:front|foreground)$/;
  if (focusSuffix.test(rest)) {
    front = true;
    rest = rest.replace(focusSuffix, "");
  }
  if (/ and maximi[sz]e it$/.test(rest)) {
    layout = "maximize";
    rest = rest.replace(/ and maximi[sz]e it$/, "");
  }
  const target =
    / (?:over )?(?:(?:on|onto|to|of) )?(here|my (?:screen|monitor|display)|(?:(?:the|my) )?(?:this|current|other|second|main|primary|external|built[- ]in|mac|macbook|laptop) (?:monitor|display|screen)|(?:the |my )?(?:monitor|display|screen) (?:that )?i(?: am|['’]m) (?:currently )?(?:using|on)(?: (?:currently|right now))?)$/.exec(
      rest,
    );
  const display = target ? displayFor(target[1]!) : "same";
  if (target) rest = rest.slice(0, target.index);
  const side = / (?:(?:on|to) )?(?:the )?(left|right|top|bottom)(?: half| side)?$/.exec(rest);
  if (side) {
    layout = side[1] as ComputerWindowPlacement["layout"];
    rest = rest.slice(0, side.index);
  }
  if (!front && !target && layout === "keep") return;
  if (layout === "minimize" && (front || target)) return;
  const app = rest.replace(/ window$/, "").replace(/^what[’']?s up$/, "whatsapp");
  if (
    !/^[\p{L}\p{N}][\p{L}\p{N} '’+.-]{0,59}$/u.test(app) ||
    /\b(?:and|then|or|from|to|on|it|this|that|my|in|please)\b/.test(app)
  )
    return;
  return { app, display, layout, front };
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
