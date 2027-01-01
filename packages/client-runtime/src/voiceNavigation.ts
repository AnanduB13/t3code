export function normalizeRequest(text: string) {
  return text
    .trim()
    .toLowerCase()
    .replace(/[.!?]+$/, "")
    .replace(/\s+/g, " ")
    .replace(/^(?:(?:can|could|would) you |please,? ){1,2}/, "")
    .replace(/,? please$/, "");
}

export const voiceDestinations = new Map([
  ["spotify", "Spotify"],
  ["discord", "Discord"],
  ["whatsapp", "WhatsApp"],
  ["whats app", "WhatsApp"],
  ["finder", "Finder"],
  ["settings", "System Settings"],
  ["system settings", "System Settings"],
  ["safari", "Safari"],
  ["chrome", "Google Chrome"],
  ["google chrome", "Google Chrome"],
  ["notes", "Notes"],
  ["calendar", "Calendar"],
  ["mail", "Mail"],
  ["messages", "Messages"],
  ["maps", "Maps"],
  ["music", "Music"],
  ["preview", "Preview"],
  ["reminders", "Reminders"],
  ["gmail", "gmail"],
  ["g mail", "gmail"],
  ["youtube", "youtube"],
]);

const shortcuts = new Map<string, readonly [string, ...string[]]>([
  ["next tab", ["Tab", "Ctrl"]],
  ["previous tab", ["Tab", "Ctrl", "Shift"]],
  ["new tab", ["t", "Meta"]],
  ["address bar", ["l", "Meta"]],
  ["go back", ["[", "Meta"]],
  ["go forward", ["]", "Meta"]],
  ["reload page", ["r", "Meta"]],
  ["scroll down", ["PageDown"]],
  ["scroll up", ["PageUp"]],
  ["scroll to top", ["ArrowUp", "Meta"]],
  ["scroll to bottom", ["ArrowDown", "Meta"]],
  ["next field", ["Tab"]],
  ["previous field", ["Tab", "Shift"]],
  ["press escape", ["Escape"]],
]);

const numbers = [
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "seventeen",
  "eighteen",
  "nineteen",
  "twenty",
];
export const maxVoiceNumbers = numbers.length;

export type VoiceNavigation =
  | { kind: "shortcut"; name: string; keys: readonly [string, ...string[]] }
  | { kind: "click"; label: string }
  | { kind: "number"; number: number }
  | { kind: "numbers" | "confirm" | "dismiss" | "stop" };

// Only a complete spoken command can select a local action. Never parse model replies.
export function voiceNavigation(text: string): VoiceNavigation | undefined {
  const words = normalizeRequest(text);
  if (/^stop (?:listening|helm|voice commands)$/.test(words)) return { kind: "stop" };
  if (/^(?:hide (?:the )?numbers|cancel|cancel click)$/.test(words)) return { kind: "dismiss" };
  if (words === "confirm selection" || words === "confirm click") return { kind: "confirm" };
  if (/^show (?:the )?numbers$/.test(words)) return { kind: "numbers" };
  const name = words
    .replace(/^(?:switch|go) to (?:the )?(?=(?:next|previous) tab$)/, "")
    .replace(/^open (?:a )?new tab$/, "new tab")
    .replace(/^go to (?:the )?address bar$/, "address bar")
    .replace(/^(?:refresh|reload)(?: (?:the )?page)?$/, "reload page")
    .replace(/^scroll to the /, "scroll to ")
    .replace(/^page (up|down)$/, "scroll $1");
  const keys = shortcuts.get(name);
  if (keys) return { kind: "shortcut", name, keys };
  const target = /^(?:click|press|tap) (?:on )?(.{1,80})$/.exec(words)?.[1];
  if (!target || /\b(?:and|then|or|instead|except|not|don['’]t)\b|[.!?;,]/.test(target)) return;
  const choice = target.replace(/^number /, "");
  const number = /^\d+$/.test(choice) ? Number(choice) : numbers.indexOf(choice) + 1;
  if (number > 0) return { kind: "number", number };
  return { kind: "click", label: target };
}
