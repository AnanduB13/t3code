import { normalizeRequest, voiceDestinations } from "@t3tools/client-runtime/voice-navigation";
import type { ComputerWindowPlacement } from "@t3tools/contracts";
function displayFor(words: string): ComputerWindowPlacement["display"] {
  if (/\b(?:other|second)\b/.test(words)) return "other";
  if (/\b(?:main|primary)\b/.test(words)) return "main";
  if (/\bexternal\b/.test(words)) return "external";
  if (/\b(?:built|mac|macbook|laptop)\b/.test(words)) return "builtin";
  return "current";
}

// Parse the verb, destination and layout independently so they compose across apps.
export function voiceWindowMove(text: string) {
  let command = normalizeRequest(text).replace(/ for me$/, "");
  const combined = /^(?:open|launch) (.+?),? and (?:then )?(?:move|bring) it (.+)$/.exec(command);
  const launch = combined && voiceDestinations.get(combined[1]!);
  if (combined) {
    if (!launch || launch === "gmail" || launch === "youtube") return;
    command = "bring " + combined[1] + " " + combined[2];
  }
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
  if (launch) {
    if (!target || voiceDestinations.get(app) !== launch) return;
    return { app: launch, display, layout, front, launch: true };
  }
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
  return voiceDestinations.get(/^(?:open|launch|go to|switch to) (.+)$/.exec(command)?.[1] ?? "");
}

// The worklet sends 100 ms mono PCM frames. A transcription boundary need not end a turn.
export function utteranceDetector(onStart?: () => void, onChunk?: (audio: Float32Array) => void) {
  let frames: Float32Array[] = [];
  let quiet = 0,
    voiced = 0;
  function take(count = frames.length) {
    const audio = new Float32Array(count * 1600);
    frames.splice(0, count).forEach((part, index) => audio.set(part, index * 1600));
    return audio;
  }
  return (frame: Float32Array) => {
    let energy = 0;
    for (const sample of frame) energy += sample * sample;
    if (energy / frame.length > 0.0001) {
      quiet = 0;
      if (++voiced === 2) onStart?.();
    } else quiet++;
    if (!voiced) {
      frames = [frame];
      return;
    }
    frames.push(frame);
    if (quiet < 5) {
      // Leave a tail so the final transcription includes speech even at an exact boundary.
      if (frames.length >= 260 && onChunk) onChunk(take(250));
      return;
    }
    const audio = voiced >= 2 ? take() : undefined;
    frames = [];
    quiet = 0;
    voiced = 0;
    return audio;
  };
}
