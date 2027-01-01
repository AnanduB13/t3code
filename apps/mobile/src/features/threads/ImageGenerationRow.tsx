import { useIsFocused } from "@react-navigation/native";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { assetImageCacheKey } from "@t3tools/client-runtime/state/asset-image-cache-key";
import {
  imageGenerationLabel,
  imageItemPrompt,
  imageItemsView,
  type ImageGenerationView,
} from "@t3tools/client-runtime/state/image-generation";
import { isActiveSubagentStatus } from "@t3tools/client-runtime/state/subagentRuntime";
import {
  resolveViewedImageAsset,
  viewedImageMarkdownSource,
  type ViewedImageAsset,
} from "@t3tools/client-runtime/work-log/presentation";
import type { ThreadFeedEntry } from "@t3tools/client-runtime/work-log/thread-feed";
import type {
  EnvironmentId,
  OrchestrationV2Subagent,
  ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { Image } from "expo-image";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useId, useState, type ReactNode } from "react";
import {
  Animated as NativeAnimated,
  Easing,
  Pressable,
  StyleSheet,
  useAnimatedValue,
  View,
} from "react-native";
import Svg, { Path } from "react-native-svg";
import { withUniwind } from "uniwind";

import { MediaActionsMenu } from "../../components/MediaActionsMenu";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import type { FilePreviewItem, FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { PresentationSource } from "../../components/ui/NativePresentation";
import type { TreeRowStop } from "../../components/ui/TreeRow.types";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { useAppActive, useReduceMotionEnabled } from "../../lib/appState";
import { cn } from "../../lib/cn";
import { resolveMarkdownMediaPreview } from "../../lib/markdownMedia";
import { useImageAssetUrlState } from "../../state/assets";
import { useThreadShell } from "../../state/entities";
import { useMediaActions } from "../../state/mediaActions";
import { startEdgeLightSteps } from "./image-edge-light-steps";
import { subagentCardElapsed } from "./subagent-card-presentation";
import { useVisibleElapsedClock } from "./use-visible-second-clock";
import { useSubagentStop } from "./useSubagentStop";
import { WorkLogBlock } from "./work-log-layout";

const ThemedPath = withUniwind(Path);

const CARD = { width: 112, height: 63, borderRadius: 10 } as const;
const PILE_CARD = { width: 88, height: 50, borderRadius: 8 } as const;
const EDGE = 1.5;
/** Covers the card's corners at every angle. */
const LIGHT_SIZE = 152;
const REVEAL_SIZE = 132;
const TAIL_SECTORS = 14;

type Timing = Pick<OrchestrationV2Subagent, "status" | "startedAt" | "completedAt">;

function sectorPath(index: number): string {
  const radius = LIGHT_SIZE / 2;
  const angle = (step: number) => (step / TAIL_SECTORS) * Math.PI;
  const point = (radians: number) =>
    `${(radius + radius * Math.cos(radians)).toFixed(2)} ${(radius + radius * Math.sin(radians)).toFixed(2)}`;
  // A slight overlap hides the seams between sectors.
  return `M${radius} ${radius}L${point(angle(index))}A${radius} ${radius} 0 0 1 ${point(angle(index + 1.06))}Z`;
}

const TAIL_PATHS = Array.from({ length: TAIL_SECTORS }, (_, index) => ({
  path: sectorPath(index),
  opacity: ((index + 1) / TAIL_SECTORS) ** 1.6,
}));

/** An image being generated: a light runs round the edge of an empty picture. */
function PendingImage(props: { readonly radius: number }) {
  const progress = useAnimatedValue(0, { useNativeDriver: true });
  const appIsActive = useAppActive();
  const screenIsFocused = useIsFocused();
  const reducedMotion = useReduceMotionEnabled();
  // A native Animated value on timers, as the work shimmer uses. See
  // docs/internals/16_performance-regressions.md.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- turns the native light on timers while visible and active, and stops them on cleanup
  useEffect(() => {
    if (reducedMotion || !appIsActive || !screenIsFocused) return;
    return startEdgeLightSteps(progress);
  }, [appIsActive, progress, reducedMotion, screenIsFocused]);
  const rotate = progress.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });
  return (
    <>
      <NativeAnimated.View
        pointerEvents="none"
        style={{
          position: "absolute",
          top: "50%",
          left: "50%",
          width: LIGHT_SIZE,
          height: LIGHT_SIZE,
          marginTop: -LIGHT_SIZE / 2,
          marginLeft: -LIGHT_SIZE / 2,
          transform: [{ rotate }],
        }}
      >
        <Svg width={LIGHT_SIZE} height={LIGHT_SIZE}>
          {TAIL_PATHS.map(({ path, opacity }) => (
            <ThemedPath
              key={path}
              d={path}
              colorClassName="accent-foreground"
              fill="currentColor"
              fillOpacity={opacity}
            />
          ))}
        </Svg>
      </NativeAnimated.View>
      <View
        className="absolute overflow-hidden bg-screen"
        style={{
          top: EDGE,
          right: EDGE,
          bottom: EDGE,
          left: EDGE,
          borderRadius: props.radius - EDGE,
        }}
      >
        <PictureMark />
      </View>
    </>
  );
}

function PictureMark(props: { readonly unavailable?: boolean }) {
  return (
    <View className="flex-1 items-center justify-center bg-subtle">
      <SymbolView
        name={props.unavailable ? "exclamationmark.triangle" : "photo"}
        size={20}
        tintColorClassName="accent-icon-subtle"
        type="monochrome"
      />
    </View>
  );
}

/** Opens a finished picture from its middle; the image itself keeps its size. */
function RevealedImage(props: {
  readonly size: typeof CARD | typeof PILE_CARD;
  children: ReactNode;
}) {
  const progress = useAnimatedValue(0, { useNativeDriver: true });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- plays the native reveal once, when the image has loaded
  useEffect(() => {
    const reveal = NativeAnimated.timing(progress, {
      toValue: 1,
      duration: 620,
      easing: Easing.bezier(0.77, 0, 0.175, 1),
      useNativeDriver: true,
    });
    reveal.start();
    return () => reveal.stop();
  }, [progress]);
  const scale = progress.interpolate({ inputRange: [0, 1], outputRange: [0.02, 1] });
  const { width, height } = props.size;
  return (
    <NativeAnimated.View
      className="absolute items-center justify-center overflow-hidden"
      style={{
        top: (height - REVEAL_SIZE) / 2,
        left: (width - REVEAL_SIZE) / 2,
        width: REVEAL_SIZE,
        height: REVEAL_SIZE,
        borderRadius: REVEAL_SIZE / 2,
        transform: [{ scale }],
      }}
    >
      <NativeAnimated.View
        style={{ width, height, transform: [{ scale: NativeAnimated.divide(1, scale) }] }}
      >
        {props.children}
      </NativeAnimated.View>
    </NativeAnimated.View>
  );
}

function GeneratedImage(props: {
  readonly environmentId: EnvironmentId;
  readonly asset: ViewedImageAsset;
  readonly item: FilePreviewItem;
  readonly gallery: ReadonlyArray<FilePreviewItem>;
  readonly size: typeof CARD | typeof PILE_CARD;
  /** Opens the picture with the reveal, for an image that finished while its row was on screen. */
  readonly reveal: boolean;
  readonly onPressPreview: (source: FilePreviewSource) => void;
}) {
  const gt = useGT();
  const { asset, item } = props;
  const sourceIdentifier = useId();
  const reducedMotion = useReduceMotionEnabled();
  const state = useImageAssetUrlState(props.environmentId, asset.resource);
  const media = useMediaActions(item.actionsSource);
  const [loadedUri, setLoadedUri] = useState<string | null>(null);
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const uri = state._tag === "Success" ? state.url : null;
  const failed = state._tag === "Failure" || (uri !== null && failedUri === uri);
  const reveal = props.reveal && !reducedMotion;
  const image =
    uri === null || failed ? null : (
      <Image
        source={{
          uri,
          cacheKey:
            state._tag === "Success"
              ? assetImageCacheKey(props.environmentId, asset.resource, state.fileRevision)
              : undefined,
        }}
        contentFit="cover"
        cachePolicy="memory-disk"
        accessible={false}
        onLoad={() => setLoadedUri(uri)}
        onError={() => setFailedUri(uri)}
        style={{ width: "100%", height: "100%", opacity: loadedUri === null ? 0 : 1 }}
      />
    );
  return (
    <PresentationSource identifier={sourceIdentifier}>
      <MediaActionsMenu media={media}>
        <Pressable
          accessibilityRole="imagebutton"
          accessibilityLabel={gt`Preview ${{ name: asset.alt }}`}
          accessibilityHint={
            media.actions.length > 0 ? gt`Touch and hold for media actions` : undefined
          }
          disabled={failed}
          onPress={() => {
            const source = { ...item, sourceIdentifier };
            props.onPressPreview({
              ...source,
              gallery: props.gallery.map((other) => (other === item ? source : other)),
            });
          }}
          className="overflow-hidden bg-md-code-bg"
          style={props.size}
        >
          {failed ? (
            <PictureMark unavailable />
          ) : loadedUri === null || reveal ? (
            <PendingImage radius={props.size.borderRadius} />
          ) : null}
          {image === null ? null : reveal && loadedUri !== null ? (
            <RevealedImage size={props.size}>{image}</RevealedImage>
          ) : (
            <View style={StyleSheet.absoluteFill}>{image}</View>
          )}
        </Pressable>
      </MediaActionsMenu>
    </PresentationSource>
  );
}

function RowAction(props: {
  readonly accessibilityLabel: string;
  readonly disabled: boolean;
  readonly symbol: "stop.fill" | "tray.and.arrow.down";
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ disabled: props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      className="size-11 items-center justify-center active:opacity-70 android:size-12"
    >
      <SymbolView
        name={props.symbol}
        size={props.symbol === "stop.fill" ? 12 : 16}
        tintColorClassName={props.disabled ? "accent-icon-subtle" : "accent-icon-muted"}
        type="monochrome"
      />
    </Pressable>
  );
}

function StatusLine(props: { readonly label: string; readonly timing: Timing }) {
  const nowMs = useVisibleElapsedClock(
    isActiveSubagentStatus(props.timing.status) && props.timing.startedAt
      ? DateTime.toEpochMillis(props.timing.startedAt)
      : null,
  );
  const elapsed = subagentCardElapsed([props.timing], nowMs, useMessages(), useFormattingLocale());
  return elapsed === null ? props.label : `${props.label} · ${elapsed}`;
}

/**
 * Stands in for an agent's row while it generates an image, and keeps the finished picture in the
 * same place. The newest image is on top.
 */
export function ImageGenerationRow(props: {
  readonly view: ImageGenerationView;
  readonly threadRef: ScopedThreadRef;
  readonly workspaceRoot?: string | null | undefined;
  readonly title: string;
  readonly timing: Timing;
  readonly open?: { readonly hint: string; readonly onPress: () => void } | undefined;
  readonly stop?: TreeRowStop | null | undefined;
  readonly onPressPreview: (source: FilePreviewSource) => void;
}) {
  const { view, threadRef } = props;
  const { environmentId, threadId } = threadRef;
  const gt = useGT();
  const messages = useMessages();
  const live = view.status === "generating" || view.status === "working";
  const [startedLive] = useState(live);
  const input = { environmentId, threadId, workspaceRoot: props.workspaceRoot };
  const images = view.paths.flatMap((path) => {
    const asset = resolveViewedImageAsset(path, input);
    const media = resolveMarkdownMediaPreview(viewedImageMarkdownSource(path), {
      ...input,
      imageEmbed: true,
    });
    if (asset === null || media?.kind !== "image") return [];
    const actionsSource = media.source.actionsSource;
    const item: FilePreviewItem = {
      kind: "image",
      name: asset.alt,
      environmentId,
      resource: asset.resource,
      ...(actionsSource && "resource" in actionsSource
        ? { actionsSource: { ...actionsSource, resource: asset.resource } }
        : {}),
    };
    return [{ asset, item }];
  });
  const latest = images.at(-1);
  const latestState = useImageAssetUrlState(environmentId, latest?.asset.resource ?? null);
  const latestMedia = useMediaActions(latest?.item.actionsSource);
  const save = latestMedia.actions.find((action) => action.id === "save-to-library");
  const pile = images.length + (live ? 1 : 0) > 1;
  const size = pile ? PILE_CARD : CARD;
  const back = pile ? images.at(live ? -1 : -2) : undefined;
  const front = live ? undefined : latest;
  const picture = (image: (typeof images)[number]) => (
    <GeneratedImage
      key={image.asset.resource.path}
      environmentId={environmentId}
      asset={image.asset}
      item={image.item}
      gallery={images.map(({ item }) => item)}
      size={size}
      reveal={startedLive && image === latest}
      onPressPreview={props.onPressPreview}
    />
  );
  const dimensions =
    view.status === "ready" && view.count === 1 && latestState._tag === "Success"
      ? latestState.imageDimensions
      : undefined;
  const label = dimensions
    ? `${dimensions.width} × ${dimensions.height}`
    : view.status === "ready" && latestState._tag === "Failure"
      ? gt`Image unavailable`
      : imageGenerationLabel(view, messages);
  const text = (
    <>
      <Text numberOfLines={1} className="font-t3-medium text-sm text-foreground">
        {props.title}
      </Text>
      <Text
        numberOfLines={1}
        className={cn(
          "text-xs tabular-nums text-foreground-muted",
          view.status === "failed" && "text-danger-foreground",
        )}
      >
        {live ? <StatusLine label={label} timing={props.timing} /> : label}
      </Text>
    </>
  );
  return (
    <View className="min-h-[72px] flex-row items-center gap-3.5">
      <View style={{ width: CARD.width, height: CARD.height }}>
        {back ? (
          <View className="absolute" style={{ top: 2, left: 0, transform: [{ rotate: "-4deg" }] }}>
            {picture(back)}
          </View>
        ) : null}
        <View
          className={cn(pile && "absolute bg-screen")}
          style={
            pile
              ? {
                  top: 12,
                  left: 20,
                  padding: 2,
                  borderRadius: PILE_CARD.borderRadius + 2,
                  transform: [{ rotate: "3deg" }],
                }
              : undefined
          }
        >
          {front ? (
            picture(front)
          ) : (
            <View className="overflow-hidden bg-md-code-bg" style={size}>
              {live ? (
                <PendingImage radius={size.borderRadius} />
              ) : (
                <PictureMark unavailable={view.status !== "ready"} />
              )}
            </View>
          )}
        </View>
      </View>
      {props.open ? (
        <Pressable
          accessibilityRole="link"
          accessibilityHint={props.open.hint}
          onPress={props.open.onPress}
          className="min-h-11 min-w-0 flex-1 justify-center active:opacity-70"
        >
          {text}
        </Pressable>
      ) : (
        <View accessible className="min-w-0 flex-1 justify-center">
          {text}
        </View>
      )}
      {live && props.stop ? (
        <RowAction
          accessibilityLabel={props.stop.accessibilityLabel}
          disabled={props.stop.disabled}
          symbol="stop.fill"
          onPress={props.stop.onPress}
        />
      ) : null}
      {view.status === "ready" && save ? (
        <RowAction
          accessibilityLabel={save.title}
          disabled={save.disabled ?? false}
          symbol="tray.and.arrow.down"
          onPress={save.run}
        />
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
  const childShell = useThreadShell(
    childThreadId === null ? null : scopeThreadRef(environmentId, childThreadId),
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
  readonly workspaceRoot: string | null | undefined;
  readonly onPressPreview: (source: FilePreviewSource) => void;
}) {
  const gt = useGT();
  const items = props.entry.activities.map(({ projectedItem }) => projectedItem.item);
  const view = imageItemsView(items);
  const item = items.at(-1);
  if (!item) return null;
  return (
    <WorkLogBlock continues={props.entry.continuesWorkLog}>
      <ImageGenerationRow
        key={props.entry.id}
        view={view}
        threadRef={props.threadRef}
        workspaceRoot={props.workspaceRoot}
        title={imageItemPrompt(item) ?? gt`Image`}
        timing={{
          status: view.status === "generating" ? "running" : "completed",
          startedAt: (items.find((candidate) => candidate.completedAt === null) ?? item).startedAt,
          completedAt: item.completedAt,
        }}
        onPressPreview={props.onPressPreview}
      />
    </WorkLogBlock>
  );
}
