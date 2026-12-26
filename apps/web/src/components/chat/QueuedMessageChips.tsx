import { memo, useState, type ReactNode } from "react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { CSS } from "@dnd-kit/utilities";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  CornerUpRightIcon,
  GripVerticalIcon,
  FileTextIcon,
  ImageIcon,
  ListEndIcon,
  PauseIcon,
  PencilIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import type { QueuedPrompt } from "@t3tools/client-runtime/state/queued-prompts";
import type { MessageId } from "@t3tools/contracts";
import { part, plural, T, useGT, Var } from "gt-react";

import { Dialog, DialogPopup, DialogTitle, DialogDescription } from "../ui/dialog";
import { Button } from "../ui/button";
import { cn } from "~/lib/utils";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { isImageAttachment, type ChatImageAttachment, type ChatMessage } from "../../types";
import { buildExpandedImagePreview, type ExpandedImagePreview } from "./ExpandedImagePreview";

/** Queues longer than this collapse into a single summary row until expanded. */
const QUEUE_COLLAPSE_THRESHOLD = 3;

type PromptContent = Pick<QueuedPrompt, "text" | "attachments">;

function queuedMessageLabel(message: PromptContent): string {
  return message.text.length > 0
    ? message.text
    : message.attachments.map((attachment) => attachment.name).join(", ");
}

/**
 * Server-held follow-ups while a turn runs. Steer sends the selected prompts at the
 * provider's next accepted boundary; otherwise the queue drains in order. Edit opens the
 * prompt in the composer. Long queues collapse, and the user's expand choice holds until
 * the queue empties.
 */
export const QueuedMessageChips = memo(function QueuedMessageChips({
  queuedMessages,
  pendingMessages = [],
  steeringMessageIds = null,
  attachmentUrlById,
  steerDisabled,
  isRunning = true,
  editingMessageId = null,
  editBlockedReason = null,
  workspaceMissing = false,
  steerShortcutLabel,
  editShortcutLabel,
  onSteer,
  onRemove,
  onReorder,
  onEdit,
  onCancelEdit,
  onImageExpand,
}: {
  readonly queuedMessages: ReadonlyArray<QueuedPrompt>;
  readonly pendingMessages?: ReadonlyArray<Pick<ChatMessage, "id" | "text" | "attachments">>;
  readonly steeringMessageIds?: ReadonlyArray<MessageId> | null;
  readonly attachmentUrlById?: ReadonlyMap<string, string>;
  readonly steerDisabled?: boolean;
  /** Idle threads send a picked prompt now instead of steering it into a turn. */
  readonly isRunning?: boolean;
  /** The prompt open in the composer for editing. */
  readonly editingMessageId?: MessageId | null;
  readonly editBlockedReason?: string | null;
  readonly workspaceMissing?: boolean;
  readonly steerShortcutLabel?: string | null;
  readonly editShortcutLabel?: string | null;
  readonly onSteer: (messageId: MessageId, messageIds?: ReadonlyArray<MessageId>) => void;
  readonly onRemove: (messageId: MessageId) => void;
  readonly onReorder: (messageIds: ReadonlyArray<MessageId>) => void;
  readonly onEdit?: (message: QueuedPrompt) => void;
  readonly onCancelEdit?: () => void;
  readonly onImageExpand?: (preview: ExpandedImagePreview) => void;
}) {
  const gt = useGT();
  const [steerSelection, setSteerSelection] = useState<ReadonlyArray<MessageId> | null>(null);
  const selectedMessages = queuedMessages.filter((message) =>
    steerSelection?.includes(message.messageId),
  );
  const editingId = editingMessageId;
  const [userExpanded, setUserExpanded] = useState(false);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const queueIsEmpty = queuedMessages.length === 0;
  if (queueIsEmpty && userExpanded) setUserExpanded(false);
  if (queueIsEmpty && pendingMessages.length === 0) {
    return null;
  }

  const collapsible = queuedMessages.length > QUEUE_COLLAPSE_THRESHOLD;
  const collapsed = collapsible && !userExpanded && editingId === null;
  const nextMessage = queuedMessages[0]!;
  const held = queuedMessages.some((message) => message.holdUntilUserAction);
  const steering = steeringMessageIds !== null;
  const sendBlocked = steerDisabled === true || workspaceMissing || steering;
  const steerBlockedReason = workspaceMissing
    ? gt`Workspace folder missing`
    : steerDisabled
      ? gt`Waiting for the agent to start`
      : null;

  const handleDragEnd = (event: DragEndEvent) => {
    if (steering || event.over === null || event.active.id === event.over.id) return;
    const overId = String(event.over.id);
    const messageIds = queuedMessages.map((message) => message.messageId);
    const fromIndex = messageIds.findIndex((messageId) => messageId === String(event.active.id));
    const toIndex = messageIds.findIndex((messageId) => messageId === overId);
    if (fromIndex === -1 || toIndex === -1) return;
    onReorder(arrayMove([...messageIds], fromIndex, toIndex));
  };

  const promptContent = (queuedMessage: PromptContent) => (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      {queuedMessage.attachments.length > 0 ? (
        <span
          className="flex shrink-0 items-center -space-x-1"
          aria-label={gt`${plural(
            { count: queuedMessage.attachments.length },
            {
              one: part`${{ count: queuedMessage.attachments.length }} queued attachment: ${{ names: attachmentNames(queuedMessage) }}`,
              other: part`${{ count: queuedMessage.attachments.length }} queued attachments: ${{ names: attachmentNames(queuedMessage) }}`,
            },
          )}`}
        >
          {queuedMessage.attachments.slice(0, 3).map((attachment) => {
            const attachmentUrl = attachmentUrlById?.get(attachment.id);
            return attachment.type === "image" && attachmentUrl ? (
              <button
                key={attachment.id}
                type="button"
                aria-label={gt`Preview ${{ name: attachment.name }}`}
                disabled={!onImageExpand}
                className="size-6 overflow-hidden rounded-md border border-border/80 bg-muted enabled:cursor-zoom-in"
                onClick={() => {
                  const preview = buildExpandedImagePreview(
                    queuedImages(queuedMessage, attachmentUrlById),
                    attachment.id,
                  );
                  if (preview) onImageExpand?.(preview);
                }}
              >
                <img src={attachmentUrl} alt={attachment.name} className="size-full object-cover" />
              </button>
            ) : (
              <span
                key={attachment.id}
                aria-label={attachment.name}
                className="flex size-6 items-center justify-center rounded-md border border-border/80 bg-muted text-muted-foreground"
              >
                {attachment.type === "pdf" ? (
                  <FileTextIcon className="size-3.5" />
                ) : (
                  <ImageIcon className="size-3.5" />
                )}
              </span>
            );
          })}
          {queuedMessage.attachments.length > 3 ? (
            <span className="relative flex size-6 items-center justify-center rounded-md border border-border/80 bg-muted text-3xs text-muted-foreground">
              +{queuedMessage.attachments.length - 3}
            </span>
          ) : null}
        </span>
      ) : null}
      <span className="min-w-0 flex-1 truncate text-sm text-foreground/90">
        {queuedMessageLabel(queuedMessage)}
      </span>
    </div>
  );

  return (
    <section
      aria-label={gt`Prompt queue`}
      className="pointer-events-auto relative z-20 mx-auto w-[calc(100%_-_1.5rem)] max-w-[46.5rem] overflow-hidden rounded-2xl border border-border/70 bg-card shadow-sm"
    >
      {held ? (
        <div className="flex items-center gap-2 border-b border-border/60 px-3 py-1.5 text-2xs text-muted-foreground">
          <PauseIcon className="size-3 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate">
            <T>Queue paused. Nothing sends until you send or steer a prompt.</T>
          </span>
        </div>
      ) : null}
      {queueIsEmpty ? null : collapsed ? (
        <button
          type="button"
          aria-expanded={false}
          aria-label={gt`Show all ${{ count: queuedMessages.length }} queued prompts`}
          onClick={() => setUserExpanded(true)}
          className="group flex w-full min-w-0 items-center gap-2.5 px-3 py-2 text-left hover:bg-accent/30 focus-visible:bg-accent/30 focus-visible:outline-none"
        >
          <ListEndIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="shrink-0 text-xs text-muted-foreground">
            <T context="the next queued prompt">Next</T>
          </span>
          <span className="min-w-0 flex-1 truncate text-sm text-foreground/90">
            {queuedMessageLabel(nextMessage)}
          </span>
          {steering ? <SendingStatus /> : null}
          <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-2xs font-medium tabular-nums text-muted-foreground group-hover:text-foreground">
            <T>
              <Var>{queuedMessages.length}</Var> queued
            </T>
          </span>
          <ChevronUpIcon
            className="size-3.5 shrink-0 text-muted-foreground group-hover:text-foreground"
            aria-hidden="true"
          />
        </button>
      ) : (
        <>
          {collapsible ? (
            <div className="flex items-center justify-between gap-2 border-b border-border/60 py-1 pr-1.5 pl-3">
              <span className="text-2xs font-medium tabular-nums text-muted-foreground">
                <T>
                  <Var>{queuedMessages.length}</Var> queued prompts
                </T>
              </span>
              <Button
                size="xs"
                variant="ghost"
                aria-expanded={true}
                disabled={editingId !== null}
                onClick={() => setUserExpanded(false)}
              >
                <T>Collapse</T>
                <ChevronDownIcon className="size-3" />
              </Button>
            </div>
          ) : null}
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            modifiers={[restrictToVerticalAxis]}
            onDragEnd={handleDragEnd}
          >
            <SortableContext
              items={queuedMessages.map((message) => message.messageId)}
              strategy={verticalListSortingStrategy}
            >
              <ol className="max-h-[min(20rem,45vh)] divide-y divide-border/60 overflow-y-auto overscroll-contain">
                {queuedMessages.map((queuedMessage, index) => (
                  <SortableQueuedMessageRow
                    key={queuedMessage.messageId}
                    id={queuedMessage.messageId}
                    disabled={editingId !== null || steering}
                  >
                    {({ attributes, listeners, setNodeRef, style, isDragging }) => (
                      <li
                        ref={setNodeRef}
                        style={style}
                        aria-current={editingId === queuedMessage.messageId ? "true" : undefined}
                        className={cn(
                          "flex min-w-0 items-center gap-2 px-3 py-2",
                          editingId === queuedMessage.messageId && "bg-accent/30",
                          isDragging && "relative z-10 bg-card shadow-md",
                        )}
                      >
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <button
                                type="button"
                                className="flex size-5 shrink-0 cursor-grab touch-none items-center justify-center rounded text-muted-foreground hover:bg-accent/40 hover:text-foreground active:cursor-grabbing disabled:cursor-default disabled:opacity-40"
                                aria-label={gt`Reorder queued prompt ${{ position: index + 1 }}`}
                                disabled={editingId !== null || steering}
                                {...attributes}
                                {...listeners}
                              />
                            }
                          >
                            <GripVerticalIcon className="size-3.5" />
                          </TooltipTrigger>
                          <TooltipPopup side="top">
                            {gt`Drag to reorder prompt ${{ position: index + 1 }}`}
                          </TooltipPopup>
                        </Tooltip>
                        {promptContent(queuedMessage)}
                        <div className="flex shrink-0 items-center gap-1">
                          {steeringMessageIds?.includes(queuedMessage.messageId) ? (
                            <SendingStatus />
                          ) : editingId === queuedMessage.messageId ? (
                            <>
                              <span className="text-2xs text-muted-foreground">
                                <T>Editing in the composer</T>
                              </span>
                              <Button
                                size="xs"
                                variant="ghost"
                                aria-label={gt`Cancel editing queued message`}
                                onClick={() => onCancelEdit?.()}
                              >
                                <XIcon className="size-3" />
                                <T>Cancel</T>
                              </Button>
                            </>
                          ) : (
                            <>
                              <Tooltip>
                                <TooltipTrigger
                                  render={
                                    <Button
                                      size="icon-xs"
                                      variant="ghost"
                                      aria-label={gt`Edit queued message`}
                                      disabled={
                                        !onEdit ||
                                        editingId !== null ||
                                        editBlockedReason !== null ||
                                        queuedMessage.context?.guest !== undefined
                                      }
                                      onClick={() => onEdit?.(queuedMessage)}
                                    />
                                  }
                                >
                                  <PencilIcon className="size-3" />
                                </TooltipTrigger>
                                <TooltipPopup side="top" className="max-w-72 whitespace-normal">
                                  {editBlockedReason ??
                                    (queuedMessage.context?.guest !== undefined
                                      ? gt`A guest's prompt can be removed, not edited`
                                      : index === queuedMessages.length - 1 && editShortcutLabel
                                        ? gt`Edit in the composer (${{ shortcut: editShortcutLabel }})`
                                        : gt`Edit in the composer`)}
                                </TooltipPopup>
                              </Tooltip>
                              <Tooltip>
                                <TooltipTrigger
                                  render={
                                    <Button
                                      size="xs"
                                      variant="ghost"
                                      disabled={sendBlocked}
                                      aria-label={
                                        isRunning
                                          ? gt`Steer queued prompt ${{ position: index + 1 }}`
                                          : gt`Send now: queued prompt ${{ position: index + 1 }}`
                                      }
                                      onClick={() => {
                                        if (queuedMessages.length === 1)
                                          onSteer(queuedMessage.messageId);
                                        else setSteerSelection([queuedMessage.messageId]);
                                      }}
                                    />
                                  }
                                >
                                  <CornerUpRightIcon className="size-3" />
                                  {isRunning
                                    ? gt({
                                        context: "verb, send a queued prompt into the running turn",
                                      })`Steer`
                                    : gt`Send now`}
                                </TooltipTrigger>
                                <TooltipPopup side="top" className="max-w-72 whitespace-normal">
                                  {steerBlockedReason ??
                                    (index === 0 && steerShortcutLabel
                                      ? isRunning
                                        ? gt`Send this prompt into the active turn (${{ shortcut: steerShortcutLabel }})`
                                        : gt`Send this queued prompt now (${{ shortcut: steerShortcutLabel }})`
                                      : isRunning
                                        ? gt`Send this prompt into the active turn`
                                        : gt`Send this queued prompt now`)}
                                </TooltipPopup>
                              </Tooltip>
                              <Tooltip>
                                <TooltipTrigger
                                  render={
                                    <Button
                                      size="icon-xs"
                                      variant="ghost"
                                      aria-label={gt`Remove queued message`}
                                      onClick={() => onRemove(queuedMessage.messageId)}
                                    />
                                  }
                                >
                                  <Trash2Icon className="size-3" />
                                </TooltipTrigger>
                                <TooltipPopup side="top">
                                  <T>Remove from queue</T>
                                </TooltipPopup>
                              </Tooltip>
                            </>
                          )}
                        </div>
                      </li>
                    )}
                  </SortableQueuedMessageRow>
                ))}
              </ol>
            </SortableContext>
          </DndContext>
        </>
      )}
      {pendingMessages.map((message) => (
        <div key={message.id} className="flex min-w-0 items-center gap-2 px-3 py-2">
          <ListEndIcon className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
          {promptContent({ text: message.text, attachments: message.attachments ?? [] })}
          <SendingStatus />
        </div>
      ))}
      <Dialog
        open={steerSelection !== null}
        onOpenChange={(open) => {
          if (!open) setSteerSelection(null);
        }}
      >
        <DialogPopup>
          <div className="p-4">
            <DialogTitle>
              <T>Choose prompts to send</T>
            </DialogTitle>
            <DialogDescription>
              <T>Selected prompts are sent in queue order. Unselected prompts stay queued.</T>
            </DialogDescription>
            <div className="my-4 max-h-64 space-y-2 overflow-y-auto">
              {queuedMessages.map((message, index) => (
                <label
                  key={message.messageId}
                  className="flex items-start gap-3 rounded-md border border-border p-3 text-sm"
                >
                  <input
                    type="checkbox"
                    className="mt-1 shrink-0"
                    checked={steerSelection?.includes(message.messageId) ?? false}
                    onChange={(event) =>
                      setSteerSelection((current) =>
                        event.target.checked
                          ? [...(current ?? []), message.messageId]
                          : (current ?? []).filter((id) => id !== message.messageId),
                      )
                    }
                  />
                  <span className="min-w-0 whitespace-pre-wrap break-words">
                    {index + 1}. {queuedMessageLabel(message)}
                  </span>
                </label>
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setSteerSelection(null)}>
                <T>Cancel</T>
              </Button>
              <Button
                disabled={
                  sendBlocked ||
                  selectedMessages.length === 0 ||
                  selectedMessages.some((message) => message.messageId === editingId)
                }
                onClick={() => {
                  const target = selectedMessages.at(-1);
                  if (!target) return;
                  onSteer(
                    target.messageId,
                    selectedMessages.map((message) => message.messageId),
                  );
                  setSteerSelection(null);
                }}
              >
                {isRunning
                  ? gt`Steer selected (${{ count: selectedMessages.length }})`
                  : gt`Send selected now (${{ count: selectedMessages.length }})`}
              </Button>
            </div>
          </div>
        </DialogPopup>
      </Dialog>
    </section>
  );
});

function SendingStatus() {
  return (
    <span role="status" className="shrink-0 text-2xs text-muted-foreground">
      <T>Sending…</T>
    </span>
  );
}

function attachmentNames(message: PromptContent): string {
  return message.attachments.map((attachment) => attachment.name).join(", ");
}

function queuedImages(
  message: PromptContent,
  urlById: ReadonlyMap<string, string> | undefined,
): ReadonlyArray<ChatImageAttachment> {
  return message.attachments.filter(isImageAttachment).map((attachment) => {
    const previewUrl = urlById?.get(attachment.id);
    return previewUrl ? { ...attachment, previewUrl } : attachment;
  });
}

function SortableQueuedMessageRow({
  id,
  disabled,
  children,
}: {
  readonly id: MessageId;
  readonly disabled: boolean;
  readonly children: (bag: {
    attributes: ReturnType<typeof useSortable>["attributes"];
    listeners: ReturnType<typeof useSortable>["listeners"];
    setNodeRef: ReturnType<typeof useSortable>["setNodeRef"];
    style: { transform: string | undefined; transition: string | undefined };
    isDragging: boolean;
  }) => ReactNode;
}) {
  const sortable = useSortable({ id, disabled });
  return children({
    attributes: sortable.attributes,
    listeners: sortable.listeners,
    setNodeRef: sortable.setNodeRef,
    style: {
      transform: CSS.Transform.toString(sortable.transform),
      transition: sortable.transition,
    },
    isDragging: sortable.isDragging,
  });
}
