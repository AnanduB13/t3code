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
export function voiceDestination(text: string) {
  const command = text
    .trim()
    .toLowerCase()
    .replace(/[.!?]+$/, "")
    .replace(/\s+/g, " ");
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
