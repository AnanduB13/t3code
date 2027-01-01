import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import type {
  EnvironmentId,
  OrchestrationV2Subagent,
  ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  imageGenerationLabel,
  imageItemPrompt,
  imageItemsView,
  type ImageGenerationView,
} from "@t3tools/client-runtime/state/image-generation";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import {
  resolveViewedImageAsset,
  type ViewedImageAsset,
} from "@t3tools/client-runtime/work-log/presentation";
import * as DateTime from "effect/DateTime";
import { useGT, useMessages } from "gt-react";
import { DownloadIcon, ImageIcon, ImageOffIcon, SquareIcon } from "lucide-react";
import { use, useState, type ComponentProps, type ReactNode } from "react";

import { useAssetUrls, useAssetUrlState, useShownImageAssetUrlState } from "../../assets/assetUrls";
import { observeVisibleAnimation } from "../../lib/visibleAnimation";
import { cn } from "../../lib/utils";
import { useThreadShell } from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAtomValue } from "@effect/atom-react";
import { textDirection } from "../../textDirection";
import { cancelDetachedImage } from "../media/cancelDetachedImage";
import { MediaActions, useMediaActions } from "../media/MediaActions";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { AgentElapsed } from "./AgentElapsed";
import { assetMediaActionsSource } from "./ChatMarkdownMedia";
import { resolvePanelSubagentStopTarget } from "./threadSubagentsPanel.logic";
import { TimelineRowCtx, type TimelineRow } from "./timelineRowContext";

type Timing = ComponentProps<typeof AgentElapsed>["agent"];

const CARD_CLASS_NAME =
  "overflow-hidden bg-muted after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:ring-1 after:ring-inset after:ring-foreground/10";

/** An image being generated: a light runs round the edge of an empty picture. */
function PendingImageCard({ children }: { children?: ReactNode }) {
  return (
    <>
      <span
        aria-hidden
        ref={observeVisibleAnimation}
        className="image-edge-light absolute top-1/2 left-1/2 size-38 -translate-1/2"
      />
      <span className="absolute inset-[1.5px] flex items-center justify-center image-edge-fill text-muted-foreground">
        {children ?? <ImageIcon aria-hidden strokeWidth={1.5} className="size-5" />}
      </span>
    </>
  );
}

function GeneratedImageCard(props: {
  readonly environmentId: EnvironmentId;
  readonly asset: ViewedImageAsset;
  readonly src: string | null;
  readonly unavailable: boolean;
  /** Opens the picture with the reveal, for an image that finished while its row was on screen. */
  readonly reveal: boolean;
  readonly className?: string | undefined;
  readonly onExpand: () => void;
}) {
  const gt = useGT();
  const { asset, src } = props;
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const failed = props.unavailable || (src !== null && failedSrc === src);
  const shown = src ?? loadedSrc;
  const markLoadedIfComplete = (image: HTMLImageElement | null) => {
    // Cached images are complete before `onLoad` can fire.
    if (image?.complete && image.naturalWidth > 0) setLoadedSrc(shown);
    return cancelDetachedImage(image);
  };
  const actionsSource = assetMediaActionsSource({
    environmentId: props.environmentId,
    resource: asset.resource,
    kind: "image",
    name: asset.alt,
    src,
  });
  return (
    <MediaActions source={actionsSource} showTooltip={false}>
      <button
        type="button"
        aria-label={gt`Preview ${{ name: asset.alt }}`}
        disabled={failed}
        onClick={props.onExpand}
        className={cn(
          CARD_CLASS_NAME,
          "block focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset not-disabled:cursor-zoom-in",
          props.className,
        )}
      >
        {failed ? (
          <span className="absolute inset-0 flex items-center justify-center text-muted-foreground">
            <ImageOffIcon aria-hidden strokeWidth={1.5} className="size-5" />
          </span>
        ) : loadedSrc === null || props.reveal ? (
          <PendingImageCard />
        ) : null}
        {shown !== null && !failed ? (
          <img
            ref={markLoadedIfComplete}
            src={shown}
            alt=""
            decoding="async"
            draggable={false}
            onLoad={() => setLoadedSrc(shown)}
            onError={() => setFailedSrc(shown)}
            className={cn(
              "absolute inset-0 size-full object-cover",
              loadedSrc === null ? "invisible" : props.reveal && "animate-image-reveal",
            )}
          />
        ) : null}
      </button>
    </MediaActions>
  );
}

function SaveImageButton({
  environmentId,
  asset,
}: {
  environmentId: EnvironmentId;
  asset: ViewedImageAsset;
}) {
  const gt = useGT();
  const [saving, setSaving] = useState(false);
  const { save, canReadMedia } = useMediaActions(
    assetMediaActionsSource({
      environmentId,
      resource: asset.resource,
      kind: "image",
      name: asset.alt,
      src: null,
    }),
  );
  if (!canReadMedia) return null;
  return (
    <RowAction
      label={gt`Save image`}
      disabled={saving}
      onClick={async () => {
        setSaving(true);
        const result = await settlePromise(save);
        setSaving(false);
        if (result._tag === "Failure") {
          toastManager.add({ type: "error", title: gt`Could not save image` });
        }
      }}
    >
      <DownloadIcon aria-hidden />
    </RowAction>
  );
}

function RowAction(props: {
  readonly label: string;
  readonly disabled: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            size="icon-sm"
            variant="ghost-muted"
            aria-label={props.label}
            disabled={props.disabled}
            onClick={props.onClick}
          />
        }
      >
        {props.children}
      </TooltipTrigger>
      <TooltipPopup>{props.label}</TooltipPopup>
    </Tooltip>
  );
}

const PILE_BACK_CLASS_NAME =
  "absolute top-0.5 left-0 h-[50px] w-22 -rotate-4 rounded-(--card-radius) [--card-radius:8px]";
const PILE_FRONT_CLASS_NAME =
  "absolute top-3.5 left-5.5 h-[50px] w-22 rotate-3 rounded-(--card-radius) [--card-radius:8px] ring-2 ring-background";
const SINGLE_CLASS_NAME = "absolute inset-0 rounded-(--card-radius) [--card-radius:10px]";

/**
 * Stands in for an agent's row while it generates an image, and keeps the finished picture in the
 * same place. The newest image is on top.
 */
export function ImageGenerationRow(props: {
  readonly view: ImageGenerationView;
  readonly threadRef: ScopedThreadRef;
  readonly workspaceRoot?: string | undefined;
  readonly title: string;
  readonly timing: Timing;
  /** Props that make the title open the agent's thread. */
  readonly open?: Omit<ComponentProps<"button">, "className" | "children"> | undefined;
  readonly stop?: ReactNode;
}) {
  const { view, threadRef } = props;
  const { environmentId } = threadRef;
  const gt = useGT();
  const m = useMessages();
  const { onImageExpand } = use(TimelineRowCtx);
  const live = view.status === "generating" || view.status === "working";
  const [startedLive] = useState(live);
  const assets = view.paths.flatMap(
    (path) =>
      resolveViewedImageAsset(path, {
        threadId: threadRef.threadId,
        workspaceRoot: props.workspaceRoot,
      }) ?? [],
  );
  const latest = assets.at(-1);
  const urls = useAssetUrls(
    environmentId,
    assets.map((asset) => asset.resource),
  );
  const latestState = useShownImageAssetUrlState(
    environmentId,
    latest?.resource ?? null,
    useAssetUrlState(environmentId, latest?.resource ?? null),
  );
  const latestSrc = latestState._tag === "Success" ? latestState.url : null;
  const expand = (index: number) =>
    onImageExpand({
      images: assets.map((asset, assetIndex) => {
        const src = (asset === latest ? latestSrc : null) ?? urls[assetIndex] ?? null;
        return {
          src,
          name: asset.alt,
          actionsSource: assetMediaActionsSource({
            environmentId,
            resource: asset.resource,
            kind: "image",
            name: asset.alt,
            src,
          }),
        };
      }),
      index,
    });
  const imageCard = (index: number, className: string) => {
    const asset = assets[index]!;
    return (
      <GeneratedImageCard
        key={asset.resource.path}
        environmentId={environmentId}
        asset={asset}
        src={(asset === latest ? latestSrc : null) ?? urls[index] ?? null}
        unavailable={asset === latest && latestState._tag === "Failure"}
        reveal={startedLive && asset === latest}
        className={className}
        onExpand={() => expand(index)}
      />
    );
  };
  const pile = assets.length + (live ? 1 : 0) > 1;
  const frontIndex = live ? null : assets.length - 1;
  const backIndex = live ? assets.length - 1 : assets.length - 2;
  const frontClassName = pile ? PILE_FRONT_CLASS_NAME : SINGLE_CLASS_NAME;
  const dimensions =
    view.status === "ready" && view.count === 1 && latestState._tag === "Success"
      ? latestState.imageDimensions
      : undefined;

  return (
    <div
      data-image-generation={view.status}
      className="flex min-h-18 min-w-0 items-center gap-3.5 px-0.5"
    >
      <div className="relative isolate h-[63px] w-28 shrink-0">
        {pile ? imageCard(backIndex, PILE_BACK_CLASS_NAME) : null}
        {frontIndex !== null && frontIndex >= 0 ? (
          imageCard(frontIndex, frontClassName)
        ) : (
          <span className={cn(CARD_CLASS_NAME, frontClassName)}>
            {live ? (
              <PendingImageCard />
            ) : (
              <span className="absolute inset-0 flex items-center justify-center text-muted-foreground">
                {view.status === "ready" ? (
                  <ImageIcon aria-hidden strokeWidth={1.5} className="size-5" />
                ) : (
                  <ImageOffIcon aria-hidden strokeWidth={1.5} className="size-5" />
                )}
              </span>
            )}
          </span>
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col items-start text-sm leading-relaxed">
        {props.open ? (
          <button
            type="button"
            {...props.open}
            dir={textDirection(props.title)}
            className="max-w-full cursor-pointer truncate rounded-sm text-start font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
          >
            {props.title}
          </button>
        ) : (
          <span
            dir={textDirection(props.title)}
            className="max-w-full truncate font-medium text-foreground"
          >
            {props.title}
          </span>
        )}
        <span
          className={cn(
            "max-w-full truncate text-xs text-muted-foreground tabular-nums",
            view.status === "failed" && "text-destructive-foreground",
          )}
        >
          {dimensions ? (
            <bdi>{`${dimensions.width} × ${dimensions.height}`}</bdi>
          ) : view.status === "ready" && latestState._tag === "Failure" ? (
            gt`Image unavailable`
          ) : (
            imageGenerationLabel(view, m)
          )}
          {live ? (
            <>
              {" · "}
              <AgentElapsed agent={props.timing} />
            </>
          ) : null}
        </span>
      </div>
      {live ? props.stop : null}
      {view.status === "ready" && latest ? (
        <SaveImageButton environmentId={environmentId} asset={latest} />
      ) : null}
    </div>
  );
}

/** Stop for the agent behind an image row; nothing when this viewer cannot stop it. */
export function StopImageAgentButton(props: {
  readonly environmentId: EnvironmentId;
  readonly subagent: OrchestrationV2Subagent | null;
  readonly childThreadId: ThreadId;
}) {
  const { environmentId, childThreadId } = props;
  const gt = useGT();
  const childShell = useThreadShell(scopeThreadRef(environmentId, childThreadId));
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const canOperateWorkflow = useAtomValue(
    orchestrationEnvironment.stopWorkflow.permissionAtom(environmentId),
  );
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn);
  const stopWorkflow = useAtomCommand(orchestrationEnvironment.stopWorkflow);
  const [stopping, setStopping] = useState(false);
  const target = resolvePanelSubagentStopTarget({
    subagent: props.subagent,
    childThreadId,
    childThread: childShell?.source ?? null,
    active: true,
    canOperate,
    canOperateWorkflow,
  });
  if (target === null) return null;
  return (
    <RowAction
      label={gt`Stop subagent`}
      disabled={stopping}
      onClick={async () => {
        setStopping(true);
        const result = await (target.kind === "workflow"
          ? stopWorkflow({ environmentId, input: target.input })
          : interruptTurn({ environmentId, input: target.input }));
        setStopping(false);
        if (result._tag === "Failure") {
          toastManager.add({ type: "error", title: gt`Could not stop subagent` });
        }
      }}
    >
      <SquareIcon aria-hidden className="size-3 fill-current" />
    </RowAction>
  );
}

const isoOrNull = (value: DateTime.Utc | null) =>
  value === null ? null : DateTime.formatIso(value);

/** Images the thread's own agent generates. The composer's Stop ends that run. */
export function ImageGenerationTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "image-generation" }>;
}) {
  const gt = useGT();
  const { threadRef, workspaceRoot } = use(TimelineRowCtx);
  const view = imageItemsView(row.items);
  const item = row.items.at(-1);
  if (!threadRef || !item) return null;
  return (
    <ImageGenerationRow
      view={view}
      threadRef={threadRef}
      workspaceRoot={workspaceRoot}
      title={imageItemPrompt(item) ?? gt`Image`}
      timing={{
        status: view.status === "generating" ? "running" : "completed",
        startedAt: isoOrNull(
          (row.items.find((candidate) => candidate.completedAt === null) ?? item).startedAt,
        ),
        completedAt: isoOrNull(item.completedAt),
      }}
    />
  );
}
