import { normalizeRequest, voiceNavigation } from "@t3tools/client-runtime/voice-navigation";
import { voiceDestination, voiceWindowMove } from "./voiceCommands";

const explicitHold =
  /^(?:wait until i say (?:go(?: ahead)?|done)|let me finish|don['’]t answer yet)$/;
const finish = /^(?:go|go ahead|i['’]m done|i am done|that['’]s all|answer now|done)$/;
const cancel =
  /^(?:never mind|nevermind|cancel(?: that| click)?|discard that|stop talking|stop speaking|stop)$/;
const thinking =
  /\b(?:let me think(?: about (?:it|that))?|give me (?:a|one) (?:moment|minute|second)(?: to [^.!?]+)?|hold on|wait a (?:second|minute)|(?:(?:i[’']m |i am )?taking|i need) (?:a lot of |some |more )?time to think|still thinking|i['’]m thinking|i['’]m not (?:done|finished)|um+|uh+|hmm+)$/i;
const unfinishedEnding =
  /(?:^|\s)(?:a|an|the|to|from|for|on|in|at|of|with|and|or|but|because|if|then|when|while|between|my|your|i|can you|could you|would you|i want|i need|i was wondering|open|launch|move|bring|switch|go to|tell me about|what about|how do|how can|what is|what are|what if|something like)$/;

const needsControl = /^(?:click|press|tap)(?: on)?(?: number)?$/;

function unfinished(phrase: string) {
  if (needsControl.test(phrase)) return true;
  // "Open" by itself needs a target, but "Which apps are open?" is complete.
  if (/\b(?:apps?|applications?|programs?)\b.*\bopen$/.test(phrase)) return false;
  if (/^(?:what|which)\b.*\b(?:llm|model)\b.*\bused to$/.test(phrase)) return false;
  return unfinishedEnding.test(phrase);
}

// Only the current microphone session owns these words. Silence can discard a fragment,
// but it must never turn a waiting instruction into an action.
export function createVoiceTurn(
  send: (text: string) => void,
  status: (message: string) => void,
  unfinishedThought?: (text: string) => Promise<boolean | "ready">,
  dismiss?: () => void,
  interrupt?: () => void,
) {
  let words = "";
  let held = false;
  let pendingQuestion = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let revision = 0;
  function pause() {
    revision++;
    clearTimeout(timer);
  }
  function clear() {
    pause();
    words = "";
    held = false;
    pendingQuestion = false;
  }
  function failed(missingChunk = false) {
    pause();
    dismiss?.();
    pendingQuestion = false;
    if (!held || missingChunk) words = "";
    status(held ? "Try again · still held" : "Try again · listening");
  }
  function submit() {
    const text = words;
    clear();
    if (text) send(text);
    else status("Listening…");
  }
  function wait() {
    pendingQuestion = false;
    status(held ? "Waiting · say go ahead" : "Take your time…");
    if (!held)
      timer = setTimeout(() => {
        clear();
        status("Thought cleared · listening");
      }, 120_000);
  }
  function hear(text: string, moreAudio = false, resumed = false) {
    pause();
    // An energy spike can be a chair, a breath, or the speakers. Wait for words
    // before cancelling an answer, including while the first voice is warming up.
    if (!text.trim()) {
      if (moreAudio) return failed(true);
      if (resumed || !words) return;
      if (pendingQuestion) return schedule();
      if (!held && (voiceNavigation(words) || voiceWindowMove(words) || voiceDestination(words))) {
        return failed();
      }
      return wait();
    }
    interrupt?.();
    pendingQuestion = false;
    const phrase = normalizeRequest(text);
    if (!moreAudio && voiceNavigation(text)?.kind === "stop") {
      clear();
      return send(text);
    }
    if (!moreAudio && cancel.test(phrase)) {
      dismiss?.();
      clear();
      status("Listening…");
      return;
    }
    if (!moreAudio && explicitHold.test(phrase)) {
      dismiss?.();
      held = true;
      return wait();
    }
    if (!moreAudio && !resumed && (held || words) && finish.test(phrase)) return submit();
    if (!moreAudio && thinking.test(phrase)) {
      const prefix = text
        .trim()
        .replace(/[.!?]+$/, "")
        .replace(thinking, "")
        .replace(/[, ]+$/, "");
      if (prefix) words = [words, prefix].filter(Boolean).join(" ");
      if (resumed) return;
      return wait();
    }
    // Strip punctuation Apple Speech inserted at a pause in an incomplete clause.
    if (unfinished(normalizeRequest(words))) words = words.replace(/[.!?,]+$/, "");
    words = [words, text.trim()].filter(Boolean).join(" ");
    if (moreAudio) return;
    // Never re-arm a command on an empty recognition or after a missing chunk.
    const question =
      /^(?:yeah[, ]+|okay[, ]+)?(?:what|which|why|where|when|who|how|is|are|do|does|hey|hi|hello)\b/.test(
        normalizeRequest(words),
      );
    if (resumed) {
      pendingQuestion = !held && question && !unfinished(phrase) && !/[,;:]$/.test(text);
      return;
    }
    if (needsControl.test(normalizeRequest(words))) return wait();
    if (!held && voiceNavigation(words)) return submit();
    if (held || /^(?:this|that)$/.test(phrase) || unfinished(phrase) || /[,;:]$/.test(text))
      return wait();
    const destination = voiceDestination(words);
    if ((destination && destination !== "quit-spotify") || voiceWindowMove(words)) return submit();
    pendingQuestion = question;
    schedule(destination);
  }
  function schedule(destination?: string) {
    status("Listening…");
    // Audio already includes 500 ms of quiet. Leave room to correct a command or add a clause.
    timer = setTimeout(submit, destination ? 600 : 1500);
    if (!destination && unfinishedThought) {
      const request = revision;
      void unfinishedThought(words.slice(-1600))
        .then((incomplete) => {
          if (request !== revision || !incomplete) return;
          if (incomplete === "ready") return submit();
          pause();
          wait();
        })
        .catch(() => {
          // Older desktops and unavailable local models keep the normal pause timer.
        });
    }
  }
  return { hear, pause, clear, failed };
}
