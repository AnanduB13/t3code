import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  imageGenerationLabel,
  imageItemPrompt,
  imageItemsView,
  type ImageGenerationView,
} from "@t3tools/client-runtime/state/image-generation";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ThreadFeedEntry } from "@t3tools/client-runtime/work-log/thread-feed";
import {
  resolveViewedImageAsset,
  type ViewedImageAsset,
} from "@t3tools/client-runtime/work-log/presentation";
import type {
  EnvironmentId,
  OrchestrationV2Subagent,
  ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { Atom } from "effect/reactivity";
import { msg } from "gt-i18n";
import { type StackNavigationProp, useNavigation } from "nitro-ui-navigation";
import { Image, Text, View } from "nitro-ui-renderer";
import type { ReactNode } from "react";

import { useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import { useAssetUrlState } from "../../state/assets.ts";
import { environmentThreadShells } from "../../state/threads.ts";
import { useAssetImageLoader } from "../../ui/assetImages.ts";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { Shimmer } from "../../ui/Shimmer.tsx";
import { useTheme } from "../../ui/theme.ts";
import type { TreeRowStop } from "../../ui/TreeRow.tsx";
import { MediaMenu, saveMediaUrlToLibrary } from "../files/FilePreviews.tsx";
import { openImagePreview } from "../files/openImagePreview.ts";
import { MetaElapsed, MetaText } from "./SubagentMeta.tsx";
import { useSubagentStop } from "./useSubagentStop.ts";

const CARD = { width: 112, height: 63, radius: 10 } as const;
const PILE_CARD = { width: 88, height: 50, radius: 8 } as const;
type Card = typeof CARD | typeof PILE_CARD;

const CENTERED = { alignItems: "center", justifyContent: "center" } as const;
const ACTION_LAYOUT = { width: 44, height: 44, ...CENTERED } as const;
const NO_THREAD_SHELL_ATOM = Atom.make<EnvironmentThreadShell | null>(null);

function EmptyPicture(props: { readonly card: Card; readonly unavailable?: boolean }) {
  const theme = useTheme();
  return (
    <View
      layout={{ width: props.card.width, height: props.card.height, ...CENTERED }}
      style={{ background: theme.codeBackground, cornerRadius: props.card.radius }}
    >
      <Icon
        name={props.unavailable ? "exclamationmark.triangle" : "photo"}
        size={20}
        color={theme.iconSubtle}
      />
    </View>
  );
}

/** An image being generated: a light passes along the edge of an empty picture. */
function PendingPicture(props: { readonly card: Card }) {
  const theme = useTheme();
  const { width, height, radius } = props.card;
  return (
    <Shimmer
      active
      base={<EmptyPicture card={props.card} />}
      highlight={
        <View
          layout={{ width, height, borderWidth: 1.5 }}
          style={{ borderColor: theme.foreground, cornerRadius: radius }}
        />
      }
    />
  );
}

function GeneratedPicture(props: {
  readonly environmentId: EnvironmentId;
  readonly asset: ViewedImageAsset;
  readonly card: Card;
  readonly onPress: () => void;
}) {
  const theme = useTheme();
  const { asset, card } = props;
  const state = useAssetUrlState(props.environmentId, asset.resource);
  const image = useAssetImageLoader(props.environmentId, asset.resource, state);
  if (state._tag === "Failure") return <EmptyPicture card={card} unavailable />;
  if (state._tag !== "Success" || image === null) return <PendingPicture card={card} />;
  return (
    <MediaMenu url={state.url} media={{ name: asset.alt }}>
      <Pressable onPress={props.onPress}>
        <Image
          image={image}
          resizeMode="cover"
          layout={{ width: card.width, height: card.height, overflow: "hidden" }}
          style={{ background: theme.codeBackground, cornerRadius: card.radius }}
        />
      </Pressable>
    </MediaMenu>
  );
}

/**
 * apps/mobile's ImageGenerationRow: stands in for an agent's row while it generates an image, and
 * keeps the finished picture in the same place. The newest image is on top.
 */
export function ImageGenerationRow(props: {
  readonly view: ImageGenerationView;
  readonly threadRef: ScopedThreadRef;
  readonly workspaceRoot?: string | null;
  readonly title: string;
  readonly timing: Pick<OrchestrationV2Subagent, "status" | "startedAt">;
  readonly onOpen?: (() => void) | undefined;
  readonly stop?: TreeRowStop | null;
}) {
  const theme = useTheme();
  const m = useMessages();
  const navigation = useNavigation<StackNavigationProp<DetailRoutes>>();
  const { view, stop } = props;
  const { environmentId, threadId } = props.threadRef;
  const live = view.status === "generating" || view.status === "working";
  const assets = view.paths.flatMap(
    (path) => resolveViewedImageAsset(path, { threadId, workspaceRoot: props.workspaceRoot }) ?? [],
  );
  const latest = assets.at(-1);
  const latestState = useAssetUrlState(environmentId, latest?.resource ?? null);
  const latestUrl = latestState._tag === "Success" ? latestState.url : null;
  const pile = assets.length + (live ? 1 : 0) > 1;
  const card = pile ? PILE_CARD : CARD;
  const picture = (asset: ViewedImageAsset): ReactNode => (
    <GeneratedPicture
      key={asset.resource.path}
      environmentId={environmentId}
      asset={asset}
      card={card}
      onPress={() =>
        openImagePreview(
          navigation,
          assets.length > 1
            ? {
                environmentId,
                title: asset.alt,
                items: assets.map(({ alt, resource }) => ({ title: alt, resource })),
                initialIndex: assets.indexOf(asset),
              }
            : { environmentId, title: asset.alt, resource: asset.resource },
        )
      }
    />
  );
  const back = pile ? assets.at(live ? -1 : -2) : undefined;
  const front = live ? (
    <PendingPicture card={card} />
  ) : latest ? (
    picture(latest)
  ) : (
    <EmptyPicture card={card} unavailable={view.status !== "ready"} />
  );
  const dimensions =
    view.status === "ready" && view.count === 1 && latestState._tag === "Success"
      ? latestState.imageDimensions
      : undefined;
  const text = (
    <>
      <Text
        fontSize={14}
        fontWeight="medium"
        color={theme.foreground}
        numberOfLines={1}
        iosRenderer="label"
      >
        {props.title}
      </Text>
      <View layout={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <MetaText shrink {...(view.status === "failed" ? { color: theme.danger } : {})}>
          {dimensions
            ? `${dimensions.width} × ${dimensions.height}`
            : view.status === "ready" && latestState._tag === "Failure"
              ? m(msg("Image unavailable"))
              : imageGenerationLabel(view, m)}
        </MetaText>
        {live ? (
          <MetaElapsed
            timing={{
              status: props.timing.status,
              startedAt:
                props.timing.startedAt === null ? null : DateTime.formatIso(props.timing.startedAt),
              completedAt: null,
            }}
          />
        ) : null}
      </View>
    </>
  );
  const textLayout = { flex: 1, minHeight: 44, justifyContent: "center", gap: 2 } as const;
  return (
    <View layout={{ minHeight: 72, flexDirection: "row", alignItems: "center", gap: 14 }}>
      <View layout={{ width: CARD.width, height: CARD.height }}>
        {pile ? (
          <>
            <View layout={{ position: "absolute", top: 2, left: 0 }} style={{ rotate: -4 }}>
              {back ? picture(back) : null}
            </View>
            <View
              layout={{ position: "absolute", top: 12, left: 20, padding: 2 }}
              style={{ rotate: 3, background: theme.screen, cornerRadius: PILE_CARD.radius + 2 }}
            >
              {front}
            </View>
          </>
        ) : (
          front
        )}
      </View>
      {props.onOpen ? (
        <Pressable onPress={props.onOpen} layout={textLayout}>
          {text}
        </Pressable>
      ) : (
        <View layout={textLayout}>{text}</View>
      )}
      {live && stop ? (
        <Pressable
          onPress={() => {
            if (!stop.disabled) stop.onPress();
          }}
          layout={ACTION_LAYOUT}
        >
          <Icon
            name="stop.fill"
            size={12}
            color={stop.disabled ? theme.iconSubtle : theme.iconMuted}
          />
        </Pressable>
      ) : null}
      {view.status === "ready" && latest && latestUrl !== null ? (
        <Pressable
          onPress={() => void saveMediaUrlToLibrary(latestUrl, { name: latest.alt }, m)}
          layout={ACTION_LAYOUT}
        >
          <Icon name="tray.and.arrow.down" size={16} color={theme.iconMuted} />
        </Pressable>
      ) : null}
    </View>
  );
}

/** An agent's image row, with the Stop that ends that agent only. */
export function AgentImageGenerationRow(
  props: Omit<Parameters<typeof ImageGenerationRow>[0], "stop"> & {
    readonly environmentId: EnvironmentId;
    readonly subagent: OrchestrationV2Subagent | null;
    readonly childThreadId: ThreadId | null;
  },
) {
  const { environmentId, subagent, childThreadId, ...row } = props;
  const childShell = useAtomValue(
    childThreadId === null
      ? NO_THREAD_SHELL_ATOM
      : environmentThreadShells.threadShellAtom(scopeThreadRef(environmentId, childThreadId)),
  );
  const stop = useSubagentStop({
    environmentId,
    subagent,
    childThreadId,
    childShell: childShell?.source ?? null,
    active: true,
  });
  return <ImageGenerationRow {...row} stop={stop} />;
}

/** Images the thread's own agent generates. The composer's Stop ends that run. */
export function ThreadImageGroup(props: {
  readonly entry: Extract<ThreadFeedEntry, { type: "activity-group" }>;
  readonly threadRef: ScopedThreadRef;
  readonly workspaceRoot: string | null;
}) {
  const m = useMessages();
  const items = props.entry.activities.map(({ projectedItem }) => projectedItem.item);
  const view = imageItemsView(items);
  const item = items.at(-1);
  if (!item) return null;
  return (
    <ImageGenerationRow
      view={view}
      threadRef={props.threadRef}
      workspaceRoot={props.workspaceRoot}
      title={imageItemPrompt(item) ?? m(msg("Image"))}
      timing={{
        status: view.status === "generating" ? "running" : "completed",
        startedAt: (items.find((candidate) => candidate.completedAt === null) ?? item).startedAt,
      }}
    />
  );
}
