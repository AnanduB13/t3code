import { isHighlighterNull } from "@pierre/diffs";
import {
  createContext,
  Suspense,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { isElectron } from "../../env";
import { getSyntaxHighlighterPromise } from "../../lib/syntaxHighlighting";

export const ThreadCodeHighlightMode = createContext<"immediate" | "idle" | "paused">("immediate");

// On the web a cold syntax engine can queue hundreds of KB ahead of a
// message. Wait for a visible fence and a reading pause before fetching it.
const HIGHLIGHT_IDLE_MS = 3_000;

export function CodeHighlight({
  code,
  language,
  children,
}: {
  code: string;
  language: string;
  children: ReactNode;
}) {
  const mode = useContext(ThreadCodeHighlightMode);
  const [ready, setReady] = useState(
    () =>
      mode === "immediate" ||
      isElectron ||
      typeof IntersectionObserver === "undefined" ||
      !isHighlighterNull(),
  );
  const plain = useRef<HTMLPreElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Watches the block's visibility and the page's scrolling to load the syntax engine during a reading pause.
  useEffect(() => {
    const element = plain.current;
    if (ready || !element || mode === "paused") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;
    const reveal = () => {
      if (disposed) return;
      // Keep selected text mounted while the reader is copying it.
      const selection = document.getSelection();
      if (selection && !selection.isCollapsed && selection.containsNode(element, true)) {
        document.addEventListener("selectionchange", reveal);
        return;
      }
      setReady(true);
    };
    const load = () => {
      observer.disconnect();
      stop();
      void getSyntaxHighlighterPromise(language).then(reveal, reveal);
    };
    const schedule = (event?: Event) => {
      if (event?.target instanceof Element && !event.target.contains(element)) return;
      clearTimeout(timer);
      timer = setTimeout(load, HIGHLIGHT_IDLE_MS);
    };
    const stop = () => {
      clearTimeout(timer);
      document.removeEventListener("scroll", schedule, true);
    };
    const observer = new IntersectionObserver(([entry]) => {
      stop();
      if (entry?.isIntersecting) {
        schedule();
        document.addEventListener("scroll", schedule, true);
      }
    });
    observer.observe(element);
    return () => {
      disposed = true;
      stop();
      observer.disconnect();
      document.removeEventListener("selectionchange", reveal);
    };
  }, [language, ready, mode]);

  const text = (
    <div className="chat-markdown-shiki">
      <pre ref={plain} className="shiki">
        <code>{code}</code>
      </pre>
    </div>
  );
  return ready ? <Suspense fallback={text}>{children}</Suspense> : text;
}
