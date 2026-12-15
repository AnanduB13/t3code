import type { ComputerUseElement } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { describeCompactTree, resolveTarget } from "./computerUseTargeting.ts";

const element = (
  index: number,
  fields: Partial<ComputerUseElement> & {
    readonly rect?: readonly [number, number, number, number];
  },
): ComputerUseElement => {
  const { rect, ...rest } = fields;
  return {
    index,
    depth: rest.parentIndex === undefined ? 0 : 1,
    interactive: false,
    ...(rect ? { x: rect[0], y: rect[1], width: rect[2], height: rect[3] } : {}),
    ...rest,
  };
};

// A mail window: toolbar search field, a "Search" button, a Send button whose
// visible text is a child static text, and two separate Reply buttons.
const mail = [
  element(0, { role: "AXWindow", label: "Inbox", rect: [0, 0, 800, 600] }),
  element(1, {
    parentIndex: 0,
    role: "AXTextField",
    subRole: "AXSearchField",
    value: "Search",
    interactive: true,
    rect: [500, 10, 200, 24],
  }),
  element(2, {
    parentIndex: 0,
    role: "AXButton",
    label: "Search",
    interactive: true,
    rect: [710, 10, 60, 24],
  }),
  element(3, { parentIndex: 0, role: "AXButton", interactive: true, rect: [20, 10, 80, 24] }),
  element(4, { parentIndex: 3, role: "AXStaticText", value: "Send", rect: [30, 14, 40, 16] }),
  element(5, {
    parentIndex: 0,
    role: "AXButton",
    label: "Reply",
    interactive: true,
    rect: [20, 100, 60, 24],
  }),
  element(6, {
    parentIndex: 0,
    role: "AXButton",
    label: "Reply",
    interactive: true,
    rect: [20, 300, 60, 24],
  }),
  element(7, {
    parentIndex: 0,
    role: "AXButton",
    label: "Archive",
    enabled: false,
    interactive: true,
    rect: [120, 10, 60, 24],
  }),
  element(8, { parentIndex: 0, role: "AXGroup", rect: [0, 40, 800, 500] }),
];

describe("Computer Use text targeting", () => {
  it("clicks the button that owns a matching label, ignoring case", () => {
    expect(resolveTarget(mail, { target: "send" }).index).toBe(3);
  });

  it("uses role to choose between a field and a button with the same text", () => {
    expect(resolveTarget(mail, { target: "Search", role: "textfield" }).index).toBe(1);
    expect(resolveTarget(mail, { target: "Search", role: "button" }).index).toBe(2);
  });

  it("refuses to guess between separate controls with the same text", () => {
    expect(() => resolveTarget(mail, { target: "Reply" })).toThrow(
      /2 elements match "Reply".*\[5\].*\[6\]/,
    );
  });

  it("never targets disabled controls", () => {
    expect(() => resolveTarget(mail, { target: "Archive" })).toThrow("No visible enabled element");
  });

  it("describes controls and text without rectangles or empty groups", () => {
    const text = describeCompactTree(mail);
    expect(text).toContain('[2] button "Search"');
    expect(text).toContain('[1] textfield searchfield value="Search"');
    expect(text).not.toContain("rect=");
    expect(text).not.toContain("[8]");
    expect(describeCompactTree(mail, 80)).toMatch(/more elements omitted/);
  });
});
