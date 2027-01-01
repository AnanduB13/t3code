import type { Element, Nodes, Root } from "hast";
import { toJsxRuntime, type Components } from "hast-util-to-jsx-runtime";
import { urlAttributes } from "html-url-attributes";
import type { ReactElement } from "react";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";

import { wordsHast, type WordsHastOptions } from "../../markdown/wordsHast";
import { rehypeSpeechOffsets } from "../../speech/rehypeSpeechOffsets";

export type MarkdownUrlTransform = (url: string, key: string, node: Element) => string;

export interface MarkdownParseOptions extends WordsHastOptions {
  readonly speechOffsets?: boolean;
}

interface MarkdownRendererOptions {
  readonly markdown: MarkdownParseOptions;
  readonly components: Partial<Components>;
  readonly urlTransform: MarkdownUrlTransform;
}

// Elements are immutable, so a remount (a thread switch, a row scrolled back into view)
// reuses one instead of parsing again. Parsing is most of the cost of rendering markdown.
// An element and the hast it keeps hold about 20 bytes per source character, so ~10 MB.
const MAX_CACHED_CHARS = 500_000;
interface Rendered {
  readonly key: string;
  readonly tree: Root;
  element?: ReactElement;
}
const rendered = new Map<string, Rendered>();
let cachedChars = 0;
let nextRendererId = 0;
const addSpeechOffsets = rehypeSpeechOffsets();

// A short block still holds a whole element tree.
const ENTRY_OVERHEAD_CHARS = 200;
const entrySize = (key: string) => key.length + ENTRY_OVERHEAD_CHARS;

function remember(key: string, entry: Rendered) {
  // One huge message would otherwise evict everything else.
  if (entrySize(key) > MAX_CACHED_CHARS / 4) return;
  rendered.set(key, entry);
  cachedChars += entrySize(key);
  for (const oldest of rendered.keys()) {
    if (cachedChars <= MAX_CACHED_CHARS) break;
    rendered.delete(oldest);
    cachedChars -= entrySize(oldest);
  }
}

/** Renders markdown with Words, keeping one parse cache per option set. */
export function createMarkdownRenderer({
  markdown,
  components,
  urlTransform,
}: MarkdownRendererOptions) {
  const keyPrefix = `${nextRendererId++}\u0000`;

  // URL attributes, as react-markdown transformed them.
  const prepare = (node: Nodes) => {
    if (!("children" in node)) return;
    for (const child of node.children) {
      if (child.type !== "element") continue;
      const { properties } = child;
      for (const key in properties) {
        if (!Object.hasOwn(urlAttributes, key)) continue;
        const tags = urlAttributes[key];
        if (tags === null || tags?.includes(child.tagName)) {
          properties[key] = urlTransform(String(properties[key] || ""), key, child);
        }
      }
      prepare(child);
    }
  };

  const parse = (text: string, offset = 0): Rendered => {
    // Read Aloud addresses the entire reply, even when this tree covers just one block.
    const key = keyPrefix + offset + "\u0000" + text;
    const cached = rendered.get(key);
    if (cached !== undefined) {
      // Refresh its place in the eviction order.
      rendered.delete(key);
      rendered.set(key, cached);
      return cached;
    }
    const tree = wordsHast(text, markdown);
    if (markdown.speechOffsets) addSpeechOffsets(tree, offset);
    prepare(tree);
    return { key, tree };
  };

  // Restrict reuse to literal prose and tight, single-line bullets. Any
  // syntax, link, change in direction or other extension goes through Words.
  let tail: { source: string; offset: number; block: Element } | undefined;
  const parseStreaming = (text: string, offset = 0): Rendered => {
    const previous = tail;
    tail = undefined;
    if (text.length > 65536 || Object.keys(markdown.extensions).length || markdown.insights) {
      return parse(text, offset);
    }
    if (previous && previous.offset === offset && text.startsWith(previous.source)) {
      const { block, source } = previous;
      const suffix = text.slice(source.length);
      if (block.tagName === "p" && /^[a-zA-Z0-9 ,;!?']+$/.test(suffix)) {
        const next: Element = { ...block, children: [{ type: "text", value: text.trimEnd() }] };
        tail = { source: text, offset, block: next };
        return {
          key: keyPrefix + offset + "\u0000" + text,
          tree: { type: "root", children: [next] },
        };
      }
      if (
        block.tagName === "ul" &&
        /^\n- [a-zA-Z][a-zA-Z0-9 ,;!?']*$/.test(suffix) &&
        !source.endsWith(" ")
      ) {
        const start = source.length + 1;
        const end = text.length;
        const row: Element = {
          type: "element",
          tagName: "li",
          properties: markdown.speechOffsets
            ? { dataSpeechStart: offset + start, dataSpeechEnd: offset + end }
            : {},
          position: {
            start: { line: 1, column: start + 1, offset: start },
            end: { line: 1, column: end + 1, offset: end },
          },
          children: [{ type: "text", value: suffix.slice(3).trimEnd() }],
        };
        const next: Element = {
          ...block,
          children: [...block.children, row, { type: "text", value: "\n" }],
        };
        tail = { source: text, offset, block: next };
        return {
          key: keyPrefix + offset + "\u0000" + text,
          tree: { type: "root", children: [next] },
        };
      }
    }
    const entry = parse(text, offset);
    const block = entry.tree.children[0];
    if (
      entry.tree.children.length === 1 &&
      block?.type === "element" &&
      ((block.tagName === "p" && /^[a-zA-Z][a-zA-Z0-9 ,;!?']*$/.test(text)) ||
        (block.tagName === "ul" &&
          /^- [a-zA-Z][a-zA-Z0-9 ,;!?']*(?:\n- [a-zA-Z][a-zA-Z0-9 ,;!?']*)*$/.test(text)))
    ) {
      tail = { source: text, offset, block };
    }
    return entry;
  };

  return {
    parseStreaming,
    /** A cached entry, or a fresh one that `remember` can keep. Cached trees are shared, so callers must not change them. */
    parse,
    element: (entry: Rendered): ReactElement =>
      (entry.element ??= toJsxRuntime(entry.tree, {
        Fragment,
        components,
        ignoreInvalidStyle: true,
        jsx,
        jsxs,
        passKeys: true,
        passNode: true,
      })),
    remember(entry: Rendered) {
      if (!rendered.has(entry.key)) remember(entry.key, entry);
    },
  };
}
