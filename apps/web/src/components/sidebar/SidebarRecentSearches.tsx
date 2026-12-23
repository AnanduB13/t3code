import { useGT } from "gt-react";
import { ArrowUpLeftIcon } from "lucide-react";
import type { ReactNode, RefObject } from "react";

import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { Popover, PopoverPopup } from "../ui/popover";

/** Listed after the queries, which are trimmed, so it never equals one. */
export const CLEAR_SEARCH_HISTORY_KEY = " clear";

const scrollOptionIntoView = (node: HTMLElement | null) => {
  node?.scrollIntoView({ block: "nearest" });
};

/**
 * Recent searches in a popup under the sidebar search field; the thread list stays in place behind
 * it. The field keeps focus and drives the highlight, so `activeIndex` counts the queries first and
 * then "Clear search history".
 */
export function SidebarRecentSearches({
  open,
  anchor,
  inputRef,
  queries,
  activeIndex,
  scrollToActive,
  optionId,
  onHighlight,
  onSelect,
  onClear,
  onClose,
}: {
  open: boolean;
  anchor: RefObject<HTMLElement | null>;
  inputRef: RefObject<HTMLInputElement | null>;
  queries: ReadonlyArray<string>;
  activeIndex: number;
  scrollToActive: boolean;
  optionId: (index: number) => string;
  onHighlight: (index: number) => void;
  onSelect: (query: string) => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const option = (index: number, content: ReactNode, className: string, onClick: () => void) => (
    <div
      key={index === queries.length ? CLEAR_SEARCH_HISTORY_KEY : queries[index]}
      id={optionId(index)}
      role="option"
      aria-selected={index === activeIndex}
      ref={index === activeIndex && scrollToActive ? scrollOptionIntoView : undefined}
      className={cn(
        "flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5",
        className,
        index === activeIndex &&
          "bg-accent text-accent-foreground forced-colors:outline-2 forced-colors:outline-solid forced-colors:-outline-offset-2",
      )}
      onMouseMove={() => {
        if (index !== activeIndex) onHighlight(index);
      }}
      onClick={onClick}
    >
      {content}
    </div>
  );
  return (
    <Popover
      open={open}
      modal={false}
      onOpenChange={(next, details) => {
        if (next || details.event?.target === inputRef.current) return;
        onClose();
      }}
    >
      <PopoverPopup
        anchor={anchor}
        align="start"
        padding="none"
        className="w-(--anchor-width)"
        initialFocus={false}
        finalFocus={false}
        // Keeps focus in the search field, whose blur closes this.
        onMouseDown={(event) => event.preventDefault()}
      >
        <div
          id="sidebar-recent-searches"
          role="listbox"
          aria-label={gt`Recent searches`}
          className="p-1"
        >
          {queries.map((query, index) =>
            option(
              index,
              <>
                <span className="min-w-0 flex-1 truncate" dir={textDirection(query) ?? "auto"}>
                  {query}
                </span>
                <ArrowUpLeftIcon
                  aria-hidden
                  className="size-3.5 shrink-0 opacity-60 rtl:-scale-x-100"
                />
              </>,
              "text-sm",
              () => onSelect(query),
            ),
          )}
          {option(
            queries.length,
            gt`Clear search history`,
            "mt-1 text-xs text-muted-foreground",
            onClear,
          )}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
