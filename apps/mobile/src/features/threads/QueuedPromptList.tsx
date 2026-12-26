import { useAtomValue } from "@effect/atom-react";
import { composerModelMentionsToPlainText } from "@t3tools/client-runtime/composer-model-mentions";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  makeQueuedRunsAtom,
  queuedRunEditBlockedReason,
} from "@t3tools/client-runtime/queued-run-edit";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { detailMissedRunEnd } from "@t3tools/client-runtime/state/thread-execution";
import type { ThreadQueueWorkflowState } from "@t3tools/client-runtime/state/thread-workflows";
import {
  resolveUserMessagePresentation,
  withoutVoiceReferences,
} from "@t3tools/client-runtime/user-message";
import {
  AuthOrchestrationOperateScope,
  type ChatAttachment,
  type EnvironmentId,
  type MessageId,
  type ThreadId,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import { T, useGT, useMessages } from "gt-react-native";
import { type ReactNode, useRef, useState } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  Easing,
  FadeInDown,
  FadeOut,
  FadeOutDown,
  ReduceMotion,
  runOnJS,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { Menu } from "../../components/ui/Menu";
import { assetImageSource } from "../../lib/assetImageSource";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useStableCallback } from "../../lib/useStableCallback";
import { appAtomRegistry } from "../../state/atom-registry";
import { useAssetUrl } from "../../state/assets";
import { readThreadShell, useQuietThreadShell } from "../../state/entities";
import { useModelMentions } from "../../state/model-mentions";
import { useEnvironmentQuery } from "../../state/query";
import {
  beginQueuedRunEdit,
  isQueuedRunEditSaving,
  useQueuedRunEdit,
  useQueuedRunEditSaving,
} from "../../state/queued-run-edit";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  clampQueuedPromptDrag,
  moveQueuedPrompt,
  queuedPromptDropIndex,
  queuedPromptGapOffset,
  queuedPromptRestOffset,
} from "./queuedPromptDrag";
import { resolveThreadQueueRowControls } from "./threadQueueControlPresentation";

/** More prompts than this collapse into the floating "N queued" pill, which opens the sheet. */
export const QUEUED_PROMPT_STACK_LIMIT = 2;
const THUMBNAIL_LIMIT = 3;
const SLIDE_TIMING = {
  duration: 160,
  easing: Easing.out(Easing.cubic),
  reduceMotion: ReduceMotion.System,
} as const;
const ROW_ENTERING = FadeInDown.duration(180).reduceMotion(ReduceMotion.System);
const ROW_EXITING = FadeOut.duration(100).reduceMotion(ReduceMotion.System);
const STACK_EXITING = FadeOutDown.duration(120).reduceMotion(ReduceMotion.System);

export type QueueTarget = { readonly environmentId: EnvironmentId; readonly threadId: ThreadId };
type QueueEntry = ThreadQueueWorkflowState["queuedRuns"][number];

const NO_ENTRIES: ReadonlyArray<QueueEntry> = [];

interface QueueDrag {
  readonly from: number;
  readonly to: number;
  readonly heights: ReadonlyArray<number>;
  /** The queue the drag started on. A change from the server cancels the drag. */
  readonly orderKey: string;
  /** Let go: the row is gliding into its slot. */
  readonly released: boolean;
}

/**
 * One thread's queued prompts with everything a list of them can do. The composer's stack and
 * the queue sheet each hold one and draw it with the components below.
 */
export function useQueuedPrompts(props: {
  readonly target: QueueTarget;
  /** Nothing can be sent now, such as while the workspace folder is missing. */
  readonly dispatchBlocked: boolean;
  /** The composer took the prompt for editing. */
  readonly onEditStarted?: () => void;
}) {
  const { target } = props;
  const { environmentId, threadId } = target;
  const gt = useGT();
  const m = useMessages();
  const workflow = useAtomValue(environmentThreadDetails.queueWorkflowAtom(target));
  const pendingRequests = useAtomValue(environmentThreadDetails.pendingRequestsAtom(target));
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const threadKey = scopedThreadKey(environmentId, threadId);
  const editing = useQueuedRunEdit(threadKey);
  const isSavingEdit = useQueuedRunEditSaving(threadKey);
  const steer = useAtomCommand(threadEnvironment.steerQueuedMessage, { reportFailure: false });
  const remove = useAtomCommand(threadEnvironment.cancelQueuedRun, { reportFailure: false });
  const reorder = useAtomCommand(threadEnvironment.reorderQueuedMessages, { reportFailure: false });

  const [selection, setSelection] = useState<ReadonlyArray<MessageId> | null>(null);
  const [busyMessageId, setBusyMessageId] = useState<MessageId | null>(null);
  const busyRef = useRef(false);
  const [pendingOrder, setPendingOrder] = useState<{
    readonly ids: ReadonlyArray<MessageId>;
    readonly basedOn: string;
  } | null>(null);
  const [shownDrag, setShownDrag] = useState<QueueDrag | null>(null);
  const [dropCount, setDropCount] = useState(0);
  // A quick tap starts and ends a drag before React renders, so handlers read this copy.
  const currentDrag = useRef<QueueDrag | null>(null);
  const dragY = useSharedValue(0);
  const rowHeights = useRef(new Map<MessageId, number>());

  const queued = workflow?.queuedRuns ?? NO_ENTRIES;
  const orderKey = queued.map(({ messageId }) => messageId).join("\n");
  // The server's queue moved on, so the order shown while it was saving has done its job.
  if (pendingOrder !== null && pendingOrder.basedOn !== orderKey) setPendingOrder(null);
  const entries =
    pendingOrder?.basedOn === orderKey
      ? pendingOrder.ids.flatMap((id) => queued.filter(({ messageId }) => messageId === id))
      : queued;
  const isBusy = busyMessageId !== null;
  const canReorder =
    canOperate && !isBusy && selection === null && pendingOrder === null && entries.length > 1;

  const editBlockedReason = queuedRunEditBlockedReason(
    { openQuestionCount: pendingRequests?.userInputs.length ?? 0 },
    m,
  );

  const report = (title: string, result: AtomCommandResult<unknown, unknown>) => {
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
    Dialog.alert(
      title,
      errorDisplayMessage(squashAtomCommandFailure(result), m) ?? gt`Try again in a moment.`,
    );
  };

  const runFor = async (
    messageId: MessageId,
    failureTitle: string,
    command: () => Promise<AtomCommandResult<unknown, unknown>>,
  ) => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusyMessageId(messageId);
    const result = await command();
    busyRef.current = false;
    setBusyMessageId(null);
    report(failureTitle, result);
    return result._tag === "Success";
  };

  const send = (messageId: MessageId, messageIds?: ReadonlyArray<MessageId>) => {
    const live =
      appAtomRegistry.get(environmentThreadDetails.statusAtom(target)) === "live" &&
      !detailMissedRunEnd(
        appAtomRegistry.get(environmentThreadDetails.quietThreadAtom(target))?.projection,
        readThreadShell(target),
      );
    return steer({
      environmentId,
      input: {
        threadId,
        messageId,
        ...(messageIds ? { messageIds } : {}),
        liveWorkflow: live
          ? appAtomRegistry.get(environmentThreadDetails.queueWorkflowAtom(target))
          : null,
      },
    });
  };

  const saveOrder = async (ids: ReadonlyArray<MessageId>) => {
    setPendingOrder({ ids, basedOn: orderKey });
    const result = await reorder({ environmentId, input: { threadId, messageIds: ids } });
    if (result._tag === "Success") return;
    setPendingOrder(null);
    report(gt`Couldn’t move prompt`, result);
  };

  const move = (from: number, to: number) => {
    if (!canReorder || to < 0 || to >= entries.length) return;
    void saveOrder(
      moveQueuedPrompt(
        entries.map(({ messageId }) => messageId),
        from,
        to,
      ),
    );
  };

  const setDrag = (next: QueueDrag | null) => {
    currentDrag.current = next;
    setShownDrag(next);
  };

  const finishDrop = useStableCallback((from: number, to: number, startedOn: string) => {
    setDrag(null);
    // A fresh view per drop, so no row keeps the offset it was dragged by.
    setDropCount((count) => count + 1);
    if (to !== from && startedOn === orderKey) move(from, to);
  });

  return {
    target,
    workflow,
    entries,
    canOperate,
    canReorder,
    editBlockedReason,
    isSavingEdit,
    editingRunId: editing?.runId ?? null,
    dispatchBlocked: props.dispatchBlocked,
    busyMessageId,
    selection,
    dropCount,
    dragY,
    drag: shownDrag?.orderKey === orderKey ? shownDrag : null,
    move,
    reportRowHeight: (messageId: MessageId, height: number) => {
      rowHeights.current.set(messageId, height);
    },
    startDrag: (index: number) => {
      const heights = entries.map(({ messageId }) => rowHeights.current.get(messageId) ?? 0);
      if (!canReorder || currentDrag.current !== null || heights.includes(0)) return;
      void Haptics.selectionAsync();
      dragY.set(0);
      setDrag({ from: index, to: index, heights, orderKey, released: false });
    },
    moveDrag: (index: number, distance: number) => {
      const drag = currentDrag.current;
      if (drag === null || drag.from !== index || drag.released) return;
      dragY.set(clampQueuedPromptDrag(drag.heights, index, distance));
      const to = queuedPromptDropIndex(drag.heights, index, distance);
      if (to === drag.to) return;
      void Haptics.selectionAsync();
      setDrag({ ...drag, to });
    },
    endDrag: (index: number, distance: number, cancelled: boolean) => {
      const drag = currentDrag.current;
      if (drag === null || drag.from !== index || drag.released) return;
      const { heights, orderKey: startedOn } = drag;
      const to = cancelled ? index : queuedPromptDropIndex(heights, index, distance);
      setDrag({ ...drag, to, released: true });
      dragY.set(
        withTiming(queuedPromptRestOffset(heights, index, to), SLIDE_TIMING, () => {
          runOnJS(finishDrop)(index, to, startedOn);
        }),
      );
    },
    edit: (entry: QueueEntry) => {
      if (editBlockedReason !== null || isQueuedRunEditSaving(threadKey)) return;
      void Haptics.selectionAsync();
      beginQueuedRunEdit(
        threadKey,
        {
          runId: entry.run.id,
          messageId: entry.messageId,
          originalText: entry.text,
          modelSelection: entry.message?.followsThreadSelection
            ? (appAtomRegistry.get(environmentThreadDetails.quietThreadAtom(target))?.projection
                .thread.modelSelection ?? entry.run.modelSelection)
            : entry.run.modelSelection,
          followsThreadSelection: entry.message?.followsThreadSelection === true,
          existingAttachments: entry.attachments,
          ...(entry.context ? { context: entry.context } : {}),
        },
        makeQueuedRunsAtom({
          threadId,
          snapshot: threadEnvironment.snapshotAtom(environmentId),
          detailStatus: environmentThreadDetails.statusAtom(target),
          runs: Atom.make(
            (get) => get(environmentThreadDetails.quietThreadAtom(target))?.projection.runs ?? null,
          ),
        }),
      );
      props.onEditStarted?.();
    },
    remove: (entry: QueueEntry) =>
      runFor(entry.messageId, gt`Couldn’t remove prompt`, () =>
        remove({ environmentId, input: { threadId, runId: entry.run.id } }),
      ),
    /** Asks which prompts to send when there are several. */
    requestSend: (entry: QueueEntry) => {
      if (entries.length > 1) setSelection([entry.messageId]);
      else void runFor(entry.messageId, gt`Couldn’t steer prompt`, () => send(entry.messageId));
    },
    toggleSelected: (messageId: MessageId) =>
      setSelection((current) =>
        current?.includes(messageId)
          ? current.filter((id) => id !== messageId)
          : [...(current ?? []), messageId],
      ),
    cancelSelection: () => setSelection(null),
    sendSelection: async () => {
      const messageIds = entries.flatMap(({ messageId }) =>
        selection?.includes(messageId) ? [messageId] : [],
      );
      const messageId = messageIds.at(-1);
      if (messageId === undefined) return;
      const sent = await runFor(messageId, gt`Couldn’t steer prompt`, () =>
        send(messageId, messageIds),
      );
      if (sent) setSelection(null);
    },
  };
}

export type QueuedPrompts = ReturnType<typeof useQueuedPrompts>;

/** The composer's queue: a card tucked behind the top of the message box. */
export function QueuedPromptStack(props: {
  readonly target: QueueTarget;
  readonly dispatchBlocked: boolean;
  /** Releases a queue held after Stop or a restart so it sends in order again. */
  readonly onResume: (() => Promise<void>) | null;
}) {
  const { onResume } = props;
  const gt = useGT();
  const queue = useQueuedPrompts(props);
  const [resuming, setResuming] = useState(false);
  if (queue.entries.length === 0) return null;
  return (
    <Animated.View
      accessibilityLabel={gt`Prompt queue`}
      entering={ROW_ENTERING}
      exiting={STACK_EXITING}
      className="mx-3 -mb-3 overflow-hidden rounded-t-[20px]"
    >
      <GlassSurface
        chrome="none"
        fallbackClassName="border border-border bg-card-translucent"
        style={{ borderRadius: 20 }}
      >
        {queue.workflow?.isHeld && queue.selection === null && onResume !== null ? (
          <View className="flex-row items-center gap-2 px-3 pt-2">
            <Text className="min-w-0 flex-1 text-xs text-foreground-muted" numberOfLines={1}>
              <T>Queue paused. Nothing sends until you resume.</T>
            </Text>
            <Pressable
              accessibilityLabel={gt`Resume queue`}
              accessibilityRole="button"
              disabled={resuming || queue.busyMessageId !== null || props.dispatchBlocked}
              onPress={() => {
                setResuming(true);
                void onResume().finally(() => setResuming(false));
              }}
              className="h-8 flex-row items-center gap-1 rounded-full bg-subtle px-2.5 active:opacity-65 disabled:opacity-40"
            >
              {resuming ? (
                <ActivityIndicator size="small" colorClassName="accent-icon-muted" />
              ) : (
                <SymbolView
                  name="arrow.clockwise"
                  size={12}
                  tintColorClassName="accent-foreground-muted"
                />
              )}
              <Text className="text-xs font-t3-bold text-foreground-muted">
                <T>Resume</T>
              </Text>
            </Pressable>
          </View>
        ) : null}
        <QueuedPromptSelectionHeader queue={queue} className="px-3 pt-3" />
        <QueuedPromptRows queue={queue} rowClassName="px-3" />
        <QueuedPromptSelectionFooter queue={queue} className="px-3" />
        <View className="h-3" />
      </GlassSurface>
    </Animated.View>
  );
}

/** Explains the check boxes while the user picks prompts to send together. */
export function QueuedPromptSelectionHeader(props: {
  readonly queue: QueuedPrompts;
  readonly className: string;
}) {
  const gt = useGT();
  if (props.queue.selection === null) return null;
  return (
    <View className={`gap-1 ${props.className}`}>
      <Text className="text-sm font-t3-bold text-foreground">
        {props.queue.workflow?.activeRun ? gt`Choose prompts to steer` : gt`Choose prompts to send`}
      </Text>
      <Text className="text-xs text-foreground-muted">
        <T>Selected prompts are sent in queue order. Unselected prompts stay queued.</T>
      </Text>
    </View>
  );
}

export function QueuedPromptSelectionFooter(props: {
  readonly queue: QueuedPrompts;
  readonly className: string;
}) {
  const { queue } = props;
  const gt = useGT();
  if (queue.selection === null) return null;
  const { selection } = queue;
  const isBusy = queue.busyMessageId !== null;
  const count = queue.entries.filter(({ messageId }) => selection.includes(messageId)).length;
  return (
    <View className={`flex-row justify-end gap-3 py-2 ${props.className}`}>
      <Pressable
        accessibilityRole="button"
        disabled={isBusy}
        onPress={queue.cancelSelection}
        className="p-2 active:opacity-65"
      >
        <Text className="text-sm text-foreground-muted">
          <T>Cancel</T>
        </Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        disabled={isBusy || count === 0 || queue.dispatchBlocked}
        onPress={() => void queue.sendSelection()}
        className="rounded-full bg-subtle px-3 py-2 active:opacity-65 disabled:opacity-40"
      >
        <Text className="text-sm font-t3-bold text-foreground">
          {queue.workflow?.activeRun
            ? gt`Steer selected (${{ count }})`
            : gt`Send selected now (${{ count }})`}
        </Text>
      </Pressable>
    </View>
  );
}

export function QueuedPromptRows(props: {
  readonly queue: QueuedPrompts;
  readonly rowClassName: string;
}) {
  const { queue } = props;
  const [previewFile, setPreviewFile] = useState<FilePreviewSource | null>(null);
  const mentionedModels = useModelMentions(
    queue.target.environmentId,
    queue.entries.map(({ text }) => text).join("\n"),
  );
  return (
    <>
      {queue.entries.map((entry, index) => (
        <Animated.View
          key={entry.messageId}
          entering={ROW_ENTERING}
          exiting={ROW_EXITING}
          onLayout={(event) =>
            queue.reportRowHeight(entry.messageId, event.nativeEvent.layout.height)
          }
          style={{ zIndex: queue.drag?.from === index ? 1 : 0 }}
        >
          <DraggedRow
            key={queue.dropCount}
            dragY={queue.dragY}
            dragging={queue.drag !== null}
            lifted={queue.drag?.from === index}
            gap={queue.drag === null ? 0 : queuedPromptGapOffset(index, queue.drag)}
          >
            {index > 0 && queue.drag?.from !== index ? (
              <View className="absolute inset-x-0 top-0 h-px bg-border" />
            ) : null}
            <QueuedPromptRow
              queue={queue}
              entry={entry}
              index={index}
              className={props.rowClassName}
              modelLabel={(source) =>
                mentionedModels.find((model) => model.source === source)?.label
              }
              onPreview={setPreviewFile}
            />
          </DraggedRow>
        </Animated.View>
      ))}
      <FilePreviewModal source={previewFile} onRequestClose={() => setPreviewFile(null)} />
    </>
  );
}

/** Follows the finger while lifted; the other rows slide to open the slot it would drop into. */
function DraggedRow(props: {
  readonly dragY: SharedValue<number>;
  readonly dragging: boolean;
  readonly lifted: boolean;
  readonly gap: number;
  readonly children: ReactNode;
}) {
  const { dragY, dragging, lifted, gap } = props;
  const style = useAnimatedStyle(
    () => ({
      transform: [
        { translateY: lifted ? dragY.value : dragging ? withTiming(gap, SLIDE_TIMING) : 0 },
      ],
    }),
    [dragging, lifted, gap],
  );
  return (
    <Animated.View style={style} className={lifted ? "rounded-xl bg-card" : undefined}>
      {props.children}
    </Animated.View>
  );
}

function QueuedPromptRow(props: {
  readonly queue: QueuedPrompts;
  readonly entry: QueueEntry;
  readonly index: number;
  readonly className: string;
  readonly modelLabel: (source: string) => string | undefined;
  readonly onPreview: (source: FilePreviewSource) => void;
}) {
  const { queue, entry, index } = props;
  const { run, text, attachments, context, message, messageId } = entry;
  const { environmentId } = queue.target;
  const gt = useGT();
  const position = index + 1;
  const isRunning = queue.workflow?.activeRun != null;
  const isBusy = queue.busyMessageId !== null;
  const canSend =
    !queue.dispatchBlocked &&
    (isRunning ? !entry.stopBlocksPromotion : queue.workflow?.canSendNow === true);
  const controls = resolveThreadQueueRowControls({
    busy: isBusy || !queue.canOperate,
    canPromoteToSteer: canSend,
    canSendNow: canSend,
    editBlocked: queue.editBlockedReason !== null,
    isEditing: queue.editingRunId === run.id,
    isSavingEdit: queue.isSavingEdit,
    isGuestMessage: context?.guest !== undefined,
    text: withoutVoiceReferences(text, context, attachments),
  });
  const title =
    composerModelMentionsToPlainText(controls.displayText, props.modelLabel) ||
    (attachments.length > 0 ? gt`Attachments` : gt`Queued message`);
  const selecting = queue.selection !== null;
  const selected = queue.selection?.includes(messageId) === true;

  return (
    <View className={`min-h-12 flex-row items-center gap-2 ${props.className}`}>
      {selecting ? (
        <Pressable
          accessibilityRole="checkbox"
          accessibilityLabel={gt`Select queued prompt ${{ position }}: ${{ prompt: title }}`}
          accessibilityState={{ checked: selected }}
          disabled={isBusy}
          onPress={() => queue.toggleSelected(messageId)}
          className="size-10 items-center justify-center rounded-md bg-subtle"
        >
          <Text className="text-lg text-foreground">{selected ? "☑" : "☐"}</Text>
        </Pressable>
      ) : null}
      <PositionHandle queue={queue} index={index} />
      <Menu
        accessibilityLabel={gt`Actions for queued message ${{ number: position }}`}
        shouldOpenOnLongPress
        style={{ flex: 1 }}
        actions={[
          {
            id: "send",
            title: isRunning ? gt`Steer now` : gt`Send now`,
            image: "arrow.up",
            attributes: { disabled: selecting || !controls.canSend },
          },
          {
            id: "edit",
            title: gt({ context: "verb, menu action" })`Edit`,
            image: "pencil",
            attributes: { disabled: selecting || !controls.canEdit },
          },
          ...(queue.entries.length > 1
            ? [
                {
                  id: "moveUp",
                  title: gt`Move up`,
                  image: "chevron.up",
                  attributes: { disabled: !queue.canReorder || index === 0 },
                },
                {
                  id: "moveDown",
                  title: gt`Move down`,
                  image: "chevron.down",
                  attributes: {
                    disabled: !queue.canReorder || index === queue.entries.length - 1,
                  },
                },
              ]
            : []),
          {
            id: "remove",
            title: gt({ context: "verb, menu action" })`Remove`,
            attributes: { disabled: selecting || !controls.canDismiss, destructive: true },
          },
        ]}
        onPressAction={({ nativeEvent }) => {
          if (nativeEvent.event === "send") queue.requestSend(entry);
          if (nativeEvent.event === "edit") queue.edit(entry);
          if (nativeEvent.event === "moveUp") queue.move(index, index - 1);
          if (nativeEvent.event === "moveDown") queue.move(index, index + 1);
          if (nativeEvent.event === "remove") void queue.remove(entry);
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={title}
          accessibilityHint={
            selecting
              ? undefined
              : controls.canEdit
                ? gt`Opens this message in the composer for editing`
                : (queue.editBlockedReason ?? undefined)
          }
          disabled={selecting ? isBusy : !controls.canEdit}
          onPress={() => (selecting ? queue.toggleSelected(messageId) : queue.edit(entry))}
          className="min-h-12 flex-row items-center gap-2 py-2 active:opacity-65"
        >
          <QueueAttachmentThumbnails
            environmentId={environmentId}
            attachments={attachments}
            onPressPreview={props.onPreview}
          />
          <View className="min-w-0 flex-1 gap-0.5">
            {message ? <QueuedRunSender environmentId={environmentId} message={message} /> : null}
            <Text
              className={
                controls.isEditing ? "text-sm text-foreground-muted" : "text-sm text-foreground"
              }
              numberOfLines={1}
            >
              {context?.guest === undefined ? null : (
                <Text className="font-t3-medium text-adaptive-fuchsia-600-300">
                  {`${context.guest.name}  `}
                </Text>
              )}
              {title}
            </Text>
          </View>
        </Pressable>
      </Menu>
      {controls.isEditing ? (
        <Text className="shrink-0 text-2xs uppercase tracking-wide text-primary">
          {gt({ context: "status badge on the queued message being edited" })`Editing`}
        </Text>
      ) : selecting ? null : (
        <Pressable
          accessibilityLabel={
            isRunning
              ? gt`Steer queued prompt ${{ position }}`
              : gt`Send queued prompt ${{ position }} now`
          }
          accessibilityRole="button"
          disabled={!controls.canSend}
          onPress={() => queue.requestSend(entry)}
          className="h-8 flex-row items-center gap-1 rounded-full bg-subtle px-2.5 active:opacity-65 disabled:opacity-40"
        >
          <SymbolView
            name="arrow.turn.left.up"
            size={13}
            tintColorClassName="accent-foreground-muted"
          />
          <Text className="text-xs font-t3-bold text-foreground-muted">
            {isRunning ? gt`Steer` : gt`Send now`}
          </Text>
        </Pressable>
      )}
      <Pressable
        accessibilityLabel={gt`Remove queued prompt ${{ position }}`}
        accessibilityRole="button"
        disabled={!controls.canDismiss}
        onPress={() => void queue.remove(entry)}
        className="size-8 items-center justify-center rounded-full active:bg-subtle active:opacity-65 disabled:opacity-40"
      >
        {queue.busyMessageId === messageId ? (
          <ActivityIndicator size="small" colorClassName="accent-icon-muted" />
        ) : (
          <SymbolView name="trash" size={15} tintColorClassName="accent-foreground-muted" />
        )}
      </Pressable>
    </View>
  );
}

/** The prompt's number, held and dragged to change when it is sent. */
function PositionHandle(props: { readonly queue: QueuedPrompts; readonly index: number }) {
  const { queue, index } = props;
  const gt = useGT();
  const position = index + 1;
  const lifted = queue.drag?.from === index;
  const onStart = useStableCallback(() => queue.startDrag(index));
  const onMove = useStableCallback((distance: number) => queue.moveDrag(index, distance));
  const onEnd = useStableCallback((distance: number, cancelled: boolean) =>
    queue.endDrag(index, distance, cancelled),
  );
  // Built once: the renders a drag causes must not replace the gesture under the finger.
  const [gesture] = useState(() =>
    Gesture.Pan()
      .minDistance(0)
      .shouldCancelWhenOutside(false)
      .runOnJS(true)
      .onStart(() => onStart())
      .onUpdate((event) => onMove(event.translationY))
      .onFinalize((event, success) => onEnd(event.translationY, !success)),
  );
  const badge = (
    <View
      className={`size-6 items-center justify-center rounded-full ${lifted ? "bg-primary" : "bg-subtle"}`}
    >
      <Text
        className={`text-2xs font-t3-bold ${lifted ? "text-primary-foreground" : "text-foreground-muted"}`}
      >
        {position}
      </Text>
    </View>
  );
  if (queue.entries.length < 2 || !queue.canOperate || queue.selection !== null) return badge;
  return (
    <GestureDetector gesture={gesture}>
      <View
        collapsable={false}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={gt`Reorder queued prompt ${{ position }}`}
        accessibilityHint={gt`Drag to change when this prompt is sent`}
        accessibilityState={{ disabled: !queue.canReorder }}
        accessibilityActions={[
          ...(index > 0 ? [{ name: "decrement", label: gt`Move up` }] : []),
          ...(index < queue.entries.length - 1
            ? [{ name: "increment", label: gt`Move down` }]
            : []),
        ]}
        onAccessibilityAction={({ nativeEvent }) => {
          if (nativeEvent.actionName === "decrement") queue.move(index, index - 1);
          if (nativeEvent.actionName === "increment") queue.move(index, index + 1);
        }}
        className="-mx-2 h-12 w-10 items-center justify-center"
      >
        {badge}
      </View>
    </GestureDetector>
  );
}

/** Who sent a queued message, as its sent form shows it in the thread. */
function QueuedRunSender(props: {
  readonly environmentId: EnvironmentId;
  readonly message: NonNullable<QueueEntry["message"]>;
}) {
  const gt = useGT();
  const { attribution, scheduledTaskId } = resolveUserMessagePresentation(props.message);
  const senderThreadId = attribution === "agent" ? props.message.senderThreadId : undefined;
  // A linked environment's agent sent it from a thread there.
  const linkedSender = attribution === "agent" ? props.message.linkedSender : undefined;
  const senderShell = useQuietThreadShell(
    linkedSender ?? (senderThreadId ? scopeThreadRef(props.environmentId, senderThreadId) : null),
  );
  const tasks = useEnvironmentQuery(
    scheduledTaskId
      ? serverEnvironment.scheduledTasksLive({ environmentId: props.environmentId, input: {} })
      : null,
  );
  const sender =
    attribution === "automation"
      ? {
          icon: "calendar.badge.clock" as const,
          label:
            tasks.data?.tasks.find((task) => task.id === scheduledTaskId)?.title ?? gt`Automation`,
        }
      : attribution === "agent"
        ? {
            icon: "bubble.left.and.bubble.right" as const,
            label: senderShell?.title.trim() || linkedSender?.title.trim() || gt`Agent`,
          }
        : attribution === "t3code"
          ? { icon: null, label: gt`Sent by T3 Code` }
          : null;
  if (sender === null) return null;
  return (
    <View className="flex-row items-center gap-1">
      {sender.icon ? (
        <SymbolView
          name={sender.icon}
          size={11}
          weight="medium"
          tintColorClassName="accent-foreground-muted"
          type="monochrome"
        />
      ) : null}
      <Text
        numberOfLines={1}
        className="min-w-0 shrink font-t3-medium text-2xs text-foreground-muted"
      >
        {sender.label}
      </Text>
    </View>
  );
}

function QueueAttachmentThumbnails(props: {
  readonly environmentId: EnvironmentId;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly onPressPreview: (source: FilePreviewSource) => void;
}) {
  const images = props.attachments.filter((attachment) => attachment.mimeType.startsWith("image/"));
  const gallery = images.map((attachment) => queueImagePreview(props.environmentId, attachment));
  const shown = images.slice(0, THUMBNAIL_LIMIT);
  const overflow = props.attachments.length - shown.length;
  if (props.attachments.length === 0) return null;
  return (
    <View className="shrink-0 flex-row items-center gap-1">
      {shown.map((attachment) => (
        <QueueAttachmentThumbnail
          key={attachment.id}
          environmentId={props.environmentId}
          attachment={attachment}
          onPress={() =>
            props.onPressPreview({
              ...queueImagePreview(props.environmentId, attachment),
              gallery,
            })
          }
        />
      ))}
      {overflow > 0 ? (
        <View className="h-6 min-w-6 items-center justify-center rounded bg-subtle px-1">
          <Text className="text-2xs tabular-nums text-foreground-muted">
            {shown.length === 0 ? `${overflow}` : `+${overflow}`}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function queueAttachmentResource(attachment: ChatAttachment) {
  return {
    _tag: "attachment",
    attachmentId: attachment.id,
    fileName: attachment.name,
    mimeType: attachment.mimeType,
    disposition: "inline",
  } as const;
}

function queueImagePreview(environmentId: EnvironmentId, attachment: ChatAttachment) {
  const resource = queueAttachmentResource(attachment);
  return {
    kind: "image",
    environmentId,
    resource,
    name: attachment.name,
    mimeType: attachment.mimeType,
    actionsSource: {
      name: attachment.name,
      mimeType: attachment.mimeType,
      environmentId,
      resource,
    },
  } as const;
}

function QueueAttachmentThumbnail(props: {
  readonly environmentId: EnvironmentId;
  readonly attachment: ChatAttachment;
  readonly onPress: () => void;
}) {
  const resource = queueAttachmentResource(props.attachment);
  const url = useAssetUrl(props.environmentId, resource);
  const gt = useGT();
  return (
    // Its own press target, so tapping an image previews it instead of editing the message.
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel={gt`Open ${{ name: props.attachment.name }}`}
      hitSlop={6}
      onPress={props.onPress}
      className="active:opacity-70"
    >
      {url === null ? (
        <View className="h-6 w-6 rounded bg-subtle" />
      ) : (
        <Image
          source={assetImageSource(props.environmentId, resource, url)}
          cachePolicy="memory-disk"
          contentFit="cover"
          style={{ width: 24, height: 24, borderRadius: 4 }}
          accessibilityIgnoresInvertColors
        />
      )}
    </Pressable>
  );
}
