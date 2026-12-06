import type { QueuedPrompt } from "@t3tools/client-runtime/state/queued-prompts";
import { MessageId, RunId } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import { act, render } from "../../../test/render";
import { QueuedMessageChips } from "./QueuedMessageChips";

function prompt(id: string, overrides: Partial<QueuedPrompt> = {}): QueuedPrompt {
  return {
    messageId: MessageId.make(id),
    runId: RunId.make(`run-${id}`),
    holdUntilUserAction: false,
    text: `Prompt ${id}`,
    attachments: [],
    queuedAt: "2026-10-10T00:00:00Z",
    ...overrides,
  };
}

const handlers = () => ({
  onSteer: vi.fn(),
  onRemove: vi.fn(),
  onReorder: vi.fn(),
  onEdit: vi.fn(),
  onCancelEdit: vi.fn(),
});

it("edits in the composer, marks the edited row, and blocks a second edit", async () => {
  const messages = [prompt("a"), prompt("b")];
  const props = handlers();
  await using screen = await render(<QueuedMessageChips queuedMessages={messages} {...props} />);
  const editButtons = () => [
    ...screen.container.querySelectorAll<HTMLButtonElement>(
      'button[aria-label="Edit queued message"]',
    ),
  ];
  await act(() => editButtons()[1]!.click());
  expect(props.onEdit).toHaveBeenCalledExactlyOnceWith(messages[1]);

  await screen.rerender(
    <QueuedMessageChips
      queuedMessages={messages}
      editingMessageId={messages[1]!.messageId}
      {...props}
    />,
  );
  expect(screen.container.querySelector('li[aria-current="true"]')?.textContent).toContain(
    "Editing in the composer",
  );
  expect(editButtons().map((button) => button.disabled)).toEqual([true]);
  await act(() =>
    screen.container
      .querySelector<HTMLButtonElement>('button[aria-label="Cancel editing queued message"]')!
      .click(),
  );
  expect(props.onCancelEdit).toHaveBeenCalledOnce();
});

it("disables edits while blocked and steering while the workspace is missing", async () => {
  const messages = [prompt("a", { holdUntilUserAction: true })];
  const props = handlers();
  await using screen = await render(
    <QueuedMessageChips
      queuedMessages={messages}
      editBlockedReason="Answer the question to edit queued messages"
      workspaceMissing
      {...props}
    />,
  );
  const button = (label: string) =>
    screen.container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
  expect(button("Edit queued message").disabled).toBe(true);
  expect(button("Steer queued prompt 1").disabled).toBe(true);
  expect(button("Remove queued message").disabled).toBe(false);
  expect(screen.container.textContent).toContain("Queue paused");
});
