import { useAtomValue } from "@effect/atom-react";
import {
  ASSISTANT_CITATION_MAX_TEXT_LENGTH,
  MessageId,
  type AssistantCitation,
  type ContextMenuItem,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { MessagesSquareIcon, QuoteIcon, Volume2Icon } from "lucide-react";
import {
  type MouseEvent as ReactMouseEvent,
  use,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { writeTextToClipboard } from "~/hooks/useCopyToClipboard";
import { useClientSettings } from "~/hooks/useSettings";
import { resolveShortcutCommand, type ShortcutMatchContext } from "~/keybindings";
import {
  captureAssistantTextSelection,
  type AssistantCitationSourceAnchor,
} from "~/lib/assistantTextSelection";
import { isEditableFocused } from "~/lib/editableFocus";
import {
  isSelectionRectVisible,
  observeSelectionActions,
  resolveSelectionToolbarMaxWidth,
  resolveSelectionToolbarPosition,
  type SelectionPoint,
} from "~/lib/selectionActions";
import { useOwnerWindow } from "~/lib/ownerWindow";
import { ensureLocalApi } from "~/localApi";
import { primaryServerKeybindingsAtom } from "~/state/server";
import { Button } from "../ui/button";
import { usePortalContainer } from "../ui/portal-container";
import { toastManager } from "../ui/toast";
import { BackgroundThreadContext, HiddenThreadContext } from "./backgroundThread";

function captureReply(viewport: HTMLElement, threadRef: ScopedThreadRef) {
  const captured = captureAssistantTextSelection(viewport, viewport.ownerDocument.getSelection());
  const messageId = captured?.source.dataset.assistantCitationSource;
  if (!captured || !messageId) return null;
  const { source, range, selector } = captured;
  return {
    sourceAnchor: { source, range, viewport },
    citation: {
      version: 1,
      ...threadRef,
      messageId: MessageId.make(messageId),
      ...selector,
    } satisfies AssistantCitation,
  };
}

export function AssistantSelectionToolbar({
  viewport,
  isWorking,
  threadRef,
  onCite,
  getShortcutContext,
  onAskInSideChat,
  readFromHere,
}: {
  viewport: HTMLElement | null;
  isWorking: boolean;
  threadRef: ScopedThreadRef;
  onCite?: (citation: AssistantCitation, sourceAnchor: AssistantCitationSourceAnchor) => boolean;
  getShortcutContext?: ((target?: EventTarget | null) => ShortcutMatchContext) | undefined;
  /** Starts a side chat whose unsent draft cites the selection; false keeps the selection. */
  onAskInSideChat?: (citation: AssistantCitation) => boolean;
  /** Reads a reply aloud from the start of the selection. */
  readFromHere?: {
    readonly canRead: (messageId: MessageId) => boolean;
    readonly read: (messageId: MessageId, node: Node, offset: number) => void;
  };
}) {
  const [selection, setSelection] = useState<{
    citation: AssistantCitation;
    placement: Pick<
      Parameters<typeof resolveSelectionToolbarPosition>[0],
      "bounds" | "selection" | "anchorLeft" | "release"
    >;
    sourceAnchor: AssistantCitationSourceAnchor;
  } | null>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const automatic = useClientSettings((settings) => settings.autoShowSelectionToolbar);
  const actionsRef = useRef<ReturnType<typeof observeSelectionActions> | null>(null);
  const backgroundThread = use(BackgroundThreadContext);
  const hiddenThread = use(HiddenThreadContext);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const gt = useGT();
  const view = useOwnerWindow();
  const portalContainer = usePortalContainer();
  const hasCiteShortcut =
    onCite && keybindings.some((binding) => binding.command === "chat.citeSelection");
  const dismiss = () => {
    actionsRef.current?.cancel();
    setSelection(null);
  };
  const finish = () => {
    view.getSelection()?.removeAllRanges();
    dismiss();
  };

  const openMenu = useEffectEvent(async (event: MouseEvent | KeyboardEvent) => {
    if (!viewport || event.defaultPrevented) return;
    const reply = captureReply(viewport, threadRef);
    if (!reply) return;
    const { citation, sourceAnchor } = reply;
    const { range } = sourceAnchor;
    const mouse = "clientX" in event && event.button !== -1;
    if (mouse && !sourceAnchor.source.contains(event.target as Node)) return;
    const rects = Array.from(range.getClientRects());
    const first = rects[0];
    if (!first) return;
    if (
      mouse &&
      !rects.some(
        ({ left, right, top, bottom }) =>
          event.clientX >= left &&
          event.clientX <= right &&
          event.clientY >= top &&
          event.clientY <= bottom,
      )
    ) {
      return;
    }

    const tooLong = citation.text.length > ASSISTANT_CITATION_MAX_TEXT_LENGTH;
    const items: ContextMenuItem<"copy" | "cite" | "ask" | "read">[] = [];
    if (onCite) {
      items.push({
        id: "cite",
        label: tooLong
          ? gt`Shorten selection`
          : gt({ context: "verb, button that quotes the selected text" })`Cite`,
        disabled: tooLong,
      });
    }
    if (onAskInSideChat) items.push({ id: "ask", label: gt`Ask in side chat`, disabled: tooLong });
    if (readFromHere?.canRead(citation.messageId)) {
      items.push({ id: "read", label: gt`Read from here` });
    }
    if (!items.length) return;
    items.unshift({ id: "copy", label: gt`Copy` });
    event.preventDefault();
    event.stopPropagation();
    const position = mouse
      ? { x: event.clientX, y: event.clientY }
      : { x: first.left, y: first.bottom };
    const action = await ensureLocalApi()
      .contextMenu.show(items, position, mouse ? "mouse" : "keyboard")
      .catch((error: unknown) => {
        console.error(error);
        toastManager.add({ type: "error", title: gt`Something went wrong. Try again.` });
        return null;
      });
    if (!action || !viewport.contains(sourceAnchor.source)) return;
    if (action === "copy") {
      // Use the reply's copy handler to preserve Markdown and citation metadata.
      if (!view.document.execCommand("copy")) {
        await writeTextToClipboard(citation.text).catch(() => {
          toastManager.add({ type: "error", title: gt`Failed to copy text to the clipboard.` });
        });
      }
    } else if (action === "cite" && onCite?.(citation, sourceAnchor)) {
      finish();
    } else if (action === "ask" && onAskInSideChat?.(citation)) {
      finish();
    } else if (action === "read") {
      readFromHere?.read(citation.messageId, range.startContainer, range.startOffset);
      finish();
    }
  });

  const handleKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.isComposing || event.defaultPrevented) return;
    if (!automatic && (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))) {
      void openMenu(event);
      return;
    }
    if (
      hasCiteShortcut &&
      selection &&
      selection.citation.text.length <= ASSISTANT_CITATION_MAX_TEXT_LENGTH
    ) {
      const context = getShortcutContext?.(event.target) ?? {
        editableFocus: isEditableFocused(event.target),
      };
      if (
        resolveShortcutCommand(event, keybindings, { context }) === "chat.citeSelection" &&
        // Screen readers can select reply text while focus stays in the composer.
        (!context.editableFocus ||
          (viewport !== null && captureAssistantTextSelection(viewport, view.getSelection())))
      ) {
        event.preventDefault();
        event.stopPropagation();
        if (onCite(selection.citation, selection.sourceAnchor)) finish();
        return;
      }
    }
    const toolbar = toolbarRef.current;
    if (
      !toolbar ||
      backgroundThread ||
      toolbar.contains(event.target as Node) ||
      event.key !== "Tab" ||
      event.shiftKey ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    ) {
      return;
    }
    const action = toolbar.querySelector<HTMLButtonElement>("button:enabled");
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    action.focus({ preventScroll: true });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the toolbar DOM node and places it beside the selection before paint; its size follows the actions shown
  useLayoutEffect(() => {
    const toolbar = toolbarRef.current;
    if (!toolbar || !selection) return;
    const viewport = { width: view.innerWidth, height: view.innerHeight };
    // Set before measuring: a narrow timeline wraps the actions, which changes the height, and
    // an earlier position near the right edge would wrap them sooner.
    toolbar.style.left = "0px";
    toolbar.style.maxWidth = `${resolveSelectionToolbarMaxWidth({ bounds: selection.placement.bounds, viewport })}px`;
    const position = resolveSelectionToolbarPosition({
      ...selection.placement,
      release: onCite ? (selection.placement.release ?? null) : null,
      size: { width: toolbar.offsetWidth, height: toolbar.offsetHeight },
      viewport,
    });
    toolbar.style.left = `${position.x}px`;
    toolbar.style.top = `${position.y}px`;
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the working row can move the selection without a scroll or selectionchange
  useEffect(() => {
    if (!isWorking && toolbarRef.current) actionsRef.current?.selectionChanged();
  }, [isWorking]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens on the owning window, including thread pop-outs
  useEffect(() => {
    if (!viewport || hiddenThread) return;
    const contextMenu = (event: MouseEvent) => void openMenu(event);
    if (!automatic) viewport.addEventListener("contextmenu", contextMenu, true);
    view.document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      viewport.removeEventListener("contextmenu", contextMenu, true);
      view.document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [automatic, hiddenThread, view, viewport]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- observes selections only for the floating toolbar or a configured Cite shortcut
  useEffect(() => {
    if (!viewport || hiddenThread || (!automatic && !hasCiteShortcut)) return;
    const clear = () => setSelection(null);
    const update = (release: SelectionPoint | null) => {
      const reply = captureReply(viewport, threadRef);
      if (!reply) {
        clear();
        return;
      }
      const captured = reply.sourceAnchor;
      const rect = captured.range.getBoundingClientRect();
      const viewportRect = viewport.getBoundingClientRect();
      if (!isSelectionRectVisible(rect, [viewportRect])) {
        clear();
        return;
      }
      // A selection can cross blocks with different clipping ancestors.
      const common = captured.range.commonAncestorContainer;
      const walker = view.document.createTreeWalker(common, NodeFilter.SHOW_TEXT);
      let node = common.nodeType === Node.TEXT_NODE ? common : walker.nextNode();
      let visible = false;
      for (; node && !visible; node = walker.nextNode()) {
        if (!captured.range.intersectsNode(node)) continue;
        if (node.parentElement && getComputedStyle(node.parentElement).userSelect === "none")
          continue;
        const fragment = view.document.createRange();
        fragment.selectNodeContents(node);
        if (node === captured.range.startContainer) {
          fragment.setStart(node, captured.range.startOffset);
        }
        if (node === captured.range.endContainer) {
          fragment.setEnd(node, captured.range.endOffset);
        }
        if (!fragment.toString().trim()) continue;
        const lines = Array.from(fragment.getClientRects());
        if (!lines.some((line) => isSelectionRectVisible(line, [viewportRect]))) continue;
        const clips: Pick<DOMRect, "left" | "right" | "top" | "bottom">[] = [viewportRect];
        for (
          let element = node.parentElement;
          element && element !== viewport;
          element = element.parentElement
        ) {
          const style = getComputedStyle(element);
          const clipX = style.overflowX !== "visible";
          const clipY = style.overflowY !== "visible";
          if (!clipX && !clipY) continue;
          const bounds = element.getBoundingClientRect();
          const left = bounds.left + element.clientLeft;
          const top = bounds.top + element.clientTop;
          clips.push({
            left: clipX ? left : -Infinity,
            right: clipX ? left + element.clientWidth : Infinity,
            top: clipY ? top : -Infinity,
            bottom: clipY ? top + element.clientHeight : Infinity,
          });
        }
        visible = lines.some((line) => isSelectionRectVisible(line, clips));
      }
      if (!visible) {
        clear();
        return;
      }
      setSelection({
        ...reply,
        placement: {
          bounds: viewportRect,
          selection: rect,
          // The message's own edge, so selections without a release point share one column.
          anchorLeft: captured.source.getBoundingClientRect().left,
          release,
        },
      });
    };
    const actions = observeSelectionActions({
      element: viewport,
      getActionElement: () => toolbarRef.current,
      restoreAfterScroll: true,
      immediateMultiClick: true,
      onSelection: update,
      onDismiss: clear,
    });
    actionsRef.current = actions;
    view.document.addEventListener("selectionchange", actions.selectionChanged);
    return () => {
      view.document.removeEventListener("selectionchange", actions.selectionChanged);
      actions.dispose();
      actionsRef.current = null;
      clear();
    };
  }, [automatic, hasCiteShortcut, hiddenThread, threadRef, view, viewport]);

  if (!selection || hiddenThread) return null;
  const tooLong = selection.citation.text.length > ASSISTANT_CITATION_MAX_TEXT_LENGTH;
  if (!automatic) {
    // A single-key Cite binding takes precedence over typing into the composer.
    return hasCiteShortcut && !tooLong ? (
      <span hidden data-assistant-cite-action="enabled" />
    ) : null;
  }
  const cite = (event: ReactMouseEvent<HTMLButtonElement>) => {
    let { sourceAnchor } = selection;
    // Keyboard activation reports detail 0. Keep the editor clear of a tapping finger.
    if (
      event.detail > 0 &&
      !("pointerType" in event.nativeEvent && event.nativeEvent.pointerType === "touch")
    ) {
      const source = sourceAnchor.source.getBoundingClientRect();
      sourceAnchor = {
        ...sourceAnchor,
        clickedAt: { x: event.clientX - source.left, y: event.clientY - source.top },
      };
    }
    if (tooLong || !onCite?.(selection.citation, sourceAnchor)) return false;
    finish();
    return true;
  };
  const askInSideChat = () => {
    if (tooLong || !onAskInSideChat?.(selection.citation)) return;
    finish();
  };
  const { messageId } = selection.citation;
  const readable = readFromHere?.canRead(messageId) === true;
  const read = () => {
    const { range } = selection.sourceAnchor;
    readFromHere?.read(messageId, range.startContainer, range.startOffset);
    finish();
  };
  if (!onCite && !onAskInSideChat && !readable) return null;
  return createPortal(
    <div
      ref={toolbarRef}
      role="toolbar"
      aria-label={gt`Selection actions`}
      className="fixed z-50 flex flex-wrap gap-0.5 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg"
      onPointerDown={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          dismiss();
        }
      }}
    >
      {onCite ? (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={tooLong}
          data-assistant-cite-action={tooLong ? "disabled" : "enabled"}
          aria-label={tooLong ? gt`Selection is too long to cite` : gt`Cite selection in composer`}
          onClick={cite}
        >
          <QuoteIcon aria-hidden="true" />
          {tooLong
            ? gt`Shorten selection`
            : gt({ context: "verb, button that quotes the selected text" })`Cite`}
        </Button>
      ) : null}
      {onAskInSideChat ? (
        <Button type="button" size="sm" variant="ghost" disabled={tooLong} onClick={askInSideChat}>
          <MessagesSquareIcon aria-hidden="true" />
          {gt`Ask in side chat`}
        </Button>
      ) : null}
      {readable ? (
        <Button type="button" size="sm" variant="ghost" onClick={read}>
          <Volume2Icon aria-hidden="true" />
          {gt`Read from here`}
        </Button>
      ) : null}
    </div>,
    portalContainer ?? document.body,
  );
}
