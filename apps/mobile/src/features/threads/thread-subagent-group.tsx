import { useAtomValue } from "@effect/atom-react";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import * as DateTime from "effect/DateTime";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { Pressable } from "react-native";
import { StackActions, useNavigation } from "@react-navigation/native";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isActiveSubagentStatus } from "@t3tools/client-runtime/state/subagentRuntime";
import type { EnvironmentId, OrchestrationV2TurnItem } from "@t3tools/contracts";
import { AppText as Text } from "../../components/ui/AppText";
import { subagentImageView } from "@t3tools/client-runtime/state/image-generation";
import type { FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { AgentImageGenerationRow } from "./ImageGenerationRow";
import { useImageAgents } from "../../state/entities";
import type { ThreadFeedEntry } from "@t3tools/client-runtime/work-log/thread-feed";
import { environmentThreadDetails } from "../../state/threads";
import { subagentCardElapsed } from "./subagent-card-presentation";
import { SubagentProviderMark, useSubagentProvider } from "./SubagentRow";
import { SubagentStatusDot } from "./SubagentStatusDot";
import { resolveSubagentRowPresentation } from "./threadAgentsPresentation";
import { useVisibleElapsedClock } from "./use-visible-second-clock";
import { subagentThreadTarget } from "@t3tools/client-runtime/state/thread-subagents";
import { useLinkedThreadReach } from "../../state/linkedThread";
import { WorkLogBlock, WorkLogIconSlot, WorkLogPressable } from "./work-log-layout";

import { useOpenThreadInspector } from "./thread-inspector-navigation";
import { useOpenLinkedThreadRead } from "./useOpenLinkedThread";

type SubagentItem = Extract<OrchestrationV2TurnItem, { type: "subagent" }>;
function AgentMark({ environmentId, item }: { environmentId: EnvironmentId; item: SubagentItem }) {
  return <SubagentProviderMark provider={useSubagentProvider(environmentId, item)} size={16} />;
}

function AgentElapsed({ agent }: { agent: SubagentItem }) {
  const nowMs = useVisibleElapsedClock(
    isActiveSubagentStatus(agent.status) && agent.startedAt
      ? DateTime.toEpochMillis(agent.startedAt)
      : null,
  );
  const elapsed = subagentCardElapsed([agent], nowMs, useMessages(), useFormattingLocale());
  return elapsed ? (
    <Text className="text-xs tabular-nums text-foreground-muted">{elapsed}</Text>
  ) : null;
}

export function ThreadSubagentGroup(props: {
  readonly entry: Extract<ThreadFeedEntry, { type: "activity-group" }>;
  readonly onToggle: (groupId: string, anchorKey: string) => void;
  readonly environmentId: EnvironmentId;
  readonly onPressPreview: (source: FilePreviewSource) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const openInspector = useOpenThreadInspector();
  const openLinkedRead = useOpenLinkedThreadRead();
  const { agentToggle: toggle, activities } = props.entry;
  const members = activities.flatMap(({ projectedItem }) =>
    projectedItem.item.type === "subagent" ? [projectedItem.item] : [],
  );
  const liveAgents = useAtomValue(
    environmentThreadDetails.threadAtom(scopeThreadRef(props.environmentId, members[0]!.threadId)),
    (thread) => thread?.projection.subagents,
  );
  const imageAgents = useImageAgents(scopeThreadRef(props.environmentId, members[0]!.threadId));
  const agents = members.map((item) => {
    const live = liveAgents?.find((agent) => agent.id === item.subagentId);
    const imagePaths = live?.generatedImagePaths ?? item.generatedImagePaths;
    return {
      ...item,
      status: live?.status ?? item.status,
      startedAt: live?.startedAt ?? item.startedAt,
      completedAt: live?.completedAt ?? item.completedAt,
      result: live?.result ?? item.result,
      progress: live?.progress ?? item.progress,
      ...(imagePaths ? { generatedImagePaths: imagePaths } : {}),
    };
  });
  const reach = useLinkedThreadReach(props.environmentId, agents);
  return (
    <WorkLogBlock continues={props.entry.continuesWorkLog}>
      {agents.map((agent) => {
        const presentation = resolveSubagentRowPresentation(agent, false, messages);
        // A task in a linked environment opens there, if this app is connected to it.
        const target = subagentThreadTarget(
          agent,
          props.environmentId,
          reach.ownConnection,
          reach.isLinked,
        );
        const hint =
          target === null
            ? gt`Provider-managed agent`
            : target.linked === undefined
              ? gt`Opens this agent's thread`
              : gt`Opens a read-only view of this agent's thread on ${{ label: target.linked.label }}`;
        const open = () => {
          if (target === null) return;
          if (target.linked !== undefined) {
            openLinkedRead(target, target.linked, agent.title, {
              source: {
                environmentId: props.environmentId,
                threadId: members[0]!.threadId,
              },
            });
            return;
          }
          if (
            openInspector(
              { environmentId: props.environmentId, threadId: members[0]!.threadId },
              {
                type: "thread",
                environmentId: target.environmentId,
                threadId: target.threadId,
              },
            )
          )
            return;
          navigation.dispatch(
            StackActions.push("Thread", {
              environmentId: String(target.environmentId),
              threadId: String(target.threadId),
            }),
          );
        };
        const imageView = subagentImageView(
          agent,
          agent.childThreadId === null ? null : (imageAgents.get(agent.childThreadId) ?? null),
        );
        // Files of a linked environment this app has no connection to cannot be shown from here.
        const filesReachable =
          target === null ? agent.remoteChild === undefined : target.linked === undefined;
        if (imageView !== null && filesReachable) {
          return (
            <AgentImageGenerationRow
              key={agent.id}
              view={imageView}
              threadRef={target ?? { environmentId: props.environmentId, threadId: agent.threadId }}
              title={presentation.title}
              timing={agent}
              open={target === null ? undefined : { hint, onPress: open }}
              environmentId={props.environmentId}
              subagent={liveAgents?.find(({ id }) => id === agent.subagentId) ?? null}
              childThreadId={agent.childThreadId}
              onPressPreview={props.onPressPreview}
            />
          );
        }
        return (
          <WorkLogPressable
            key={agent.id}
            accessible
            accessibilityRole={target === null ? undefined : "link"}
            accessibilityHint={hint}
            disabled={target === null}
            onPress={open}
          >
            <WorkLogIconSlot>
              <AgentMark item={agent} environmentId={props.environmentId} />
            </WorkLogIconSlot>
            <Text
              numberOfLines={1}
              className="min-w-0 flex-1 font-t3-medium text-sm text-foreground"
            >
              {presentation.title}
            </Text>
            <AgentElapsed agent={agent} />
            <Text className="text-xs text-foreground-muted">{presentation.statusLabel}</Text>
            <SubagentStatusDot tone={presentation.tone} placement="sheet" />
          </WorkLogPressable>
        );
      })}
      {toggle ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: toggle.expanded }}
          accessibilityValue={{ text: toggle.summary }}
          onPress={() => props.onToggle(toggle.groupId, props.entry.id)}
          className="min-h-[44px] justify-center pl-8 active:opacity-70"
        >
          <Text className="text-sm text-foreground-muted">
            {toggle.expanded
              ? gt`Show less`
              : gt`${plural({ count: toggle.count }, { one: part`Show ${{ count: toggle.count }} more`, other: part`Show ${{ count: toggle.count }} more` })}`}
          </Text>
        </Pressable>
      ) : null}
    </WorkLogBlock>
  );
}
