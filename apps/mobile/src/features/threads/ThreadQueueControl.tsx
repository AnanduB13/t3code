import { useAtomValue } from "@effect/atom-react";
import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { Atom } from "effect/reactivity";
import { T, useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { ScrollView, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { appAtomRegistry } from "../../state/atom-registry";
import { useQuietThreadShell } from "../../state/entities";
import { environmentServerConfigsAtom } from "../../state/server";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { armAgentAwarenessLiveActivityForLocalWork } from "../agent-awareness/remoteRegistration";
import {
  QueuedPromptRows,
  QueuedPromptSelectionFooter,
  QueuedPromptSelectionHeader,
  type QueueTarget,
  useQueuedPrompts,
} from "./QueuedPromptList";
import { useMissingWorkspace } from "./useThreadWorkspace";

const EMPTY_QUEUED_COUNT_ATOM = Atom.make(0).pipe(
  Atom.withLabel("mobile-thread-queue-count:empty"),
);

export function useThreadQueuedCount(target: QueueTarget | null) {
  return useAtomValue(
    target === null ? EMPTY_QUEUED_COUNT_ATOM : environmentThreadDetails.queuedCountAtom(target),
  );
}

export function ThreadQueueSheet({ route }: StaticScreenProps<QueueTarget>) {
  const target = route.params;
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const gt = useGT();
  const m = useMessages();
  const threadShell = useQuietThreadShell(target);
  const workspaceMissing = useMissingWorkspace(threadShell) !== null;
  const queue = useQueuedPrompts({
    target,
    dispatchBlocked: workspaceMissing,
    onEditStarted: () => navigation.goBack(),
  });
  const resumeHeldQueue = useAtomCommand(threadEnvironment.resumeThreadQueue, {
    label: "resume queue",
    reportFailure: false,
  });
  const [resuming, setResuming] = useState(false);
  const count = queue.entries.length;

  const hadQueuedRuns = useRef(count > 0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pops the navigator once the server-side queue empties after it had runs
  useEffect(() => {
    if (count > 0) {
      hadQueuedRuns.current = true;
      return;
    }
    if (hadQueuedRuns.current) navigation.goBack();
  }, [navigation, count]);

  const resume = async () => {
    setResuming(true);
    const result = await resumeHeldQueue({
      ...target,
      input: { threadId: target.threadId },
    });
    setResuming(false);
    // A usage limit holds the queue until the composer's Resume thread continues the run.
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        Dialog.alert(gt`Could not resume queue`, errorDisplayMessage(error, m) ?? gt`Try again.`);
      }
      return;
    }
    armAgentAwarenessLiveActivityForLocalWork({
      environmentId: target.environmentId,
      threadTitle: threadShell?.title ?? "",
      projectTitle:
        appAtomRegistry.get(environmentServerConfigsAtom).get(target.environmentId)?.environment
          .label ?? "T3 Code",
    });
  };

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <View collapsable={false} className="flex-1 bg-sheet">
        <SheetHeader
          title={gt({ context: "title of the queued messages sheet" })`Queued`}
          onClose={() => navigation.goBack()}
        />
        <ScreenContent>
          <ScrollView
            nestedScrollEnabled
            className="flex-1"
            // The finger moves a lifted prompt, not the list under it.
            scrollEnabled={queue.drag === null}
            // UIKit must inset content beneath the floating translucent iOS header.
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 8 }}
          >
            {queue.workflow?.isHeld && count > 0 ? (
              <View className="gap-2 px-5 py-3">
                <Text className="text-sm text-foreground-muted">
                  <T>Queue paused</T>
                </Text>
                <Button
                  label={gt`Resume queue`}
                  disabled={workspaceMissing || resuming || queue.busyMessageId !== null}
                  onPress={() => void resume()}
                />
              </View>
            ) : null}
            {queue.editBlockedReason !== null && count > 0 ? (
              <Text className="px-5 py-3 text-sm text-foreground-muted">
                {queue.editBlockedReason}
              </Text>
            ) : null}
            {count === 0 ? (
              <Text className="px-5 pt-6 text-center text-sm text-foreground-muted">
                <T>No messages waiting in this queue.</T>
              </Text>
            ) : null}
            <QueuedPromptSelectionHeader queue={queue} className="px-5 py-3" />
            <QueuedPromptRows queue={queue} rowClassName="px-5" />
          </ScrollView>
          {queue.selection === null ? null : (
            <View
              className="border-t border-border"
              style={{ paddingBottom: Math.max(insets.bottom, 8) }}
            >
              <QueuedPromptSelectionFooter queue={queue} className="px-5" />
            </View>
          )}
        </ScreenContent>
      </View>
    </GestureHandlerRootView>
  );
}
