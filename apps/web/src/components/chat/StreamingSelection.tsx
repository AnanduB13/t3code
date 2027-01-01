import { Component, type ReactNode, type RefObject } from "react";

interface Props {
  readonly root: RefObject<HTMLElement | null>;
  readonly streaming: boolean;
  readonly children: ReactNode;
}

// Updating a Text node's value resets both selection offsets in that node to
// zero. Read them before React commits, including the final streaming update.
export class StreamingSelection extends Component<Props> {
  override getSnapshotBeforeUpdate(previous: Props) {
    if (!this.props.streaming && !previous.streaming) return null;
    const root = this.props.root.current;
    const selection = root?.ownerDocument.getSelection();
    if (!root || !selection || selection.isCollapsed) return null;
    const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
    if (!anchorNode || !focusNode || (!root.contains(anchorNode) && !root.contains(focusNode))) {
      return null;
    }

    // Closing emphasis or resolving a skill can shorten the text node
    // after the selection while leaving the selected prefix unchanged.
    const end = anchorNode === focusNode ? Math.max(anchorOffset, focusOffset) : undefined;
    const anchorText = anchorNode.nodeValue?.slice(0, end);
    const focusText = focusNode.nodeValue?.slice(0, end);
    return () => {
      if (selection.anchorNode !== anchorNode || selection.focusNode !== focusNode) return;
      const anchorMoved = selection.anchorOffset !== anchorOffset;
      const focusMoved = selection.focusOffset !== focusOffset;
      if (!anchorMoved && !focusMoved) return;
      // A Markdown reparse or an edit can replace the selected content. Only
      // restore positions that are still valid in the original text.
      if (anchorMoved && (!anchorText || !anchorNode.nodeValue?.startsWith(anchorText))) return;
      if (focusMoved && (!focusText || !focusNode.nodeValue?.startsWith(focusText))) return;
      selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
    };
  }

  override componentDidUpdate(_previous: Props, _state: unknown, restore: (() => void) | null) {
    restore?.();
  }

  override render() {
    return this.props.children;
  }
}
