import { RegistryContext } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  createEnvironmentThreadDetailAtoms,
  createEnvironmentThreadStateAtoms,
  EMPTY_ENVIRONMENT_THREAD_STATE,
  EnvironmentThreads,
  type EnvironmentThreadState,
} from "@t3tools/client-runtime/state/threads";
import { EnvironmentId, MessageId, type ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { Atom, AtomRegistry } from "effect/reactivity";
import type { ReactNode } from "react";
import { expect, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import { act, render } from "../../../test/render";
import { makeThreadFixture, makeThreadProjectionFixture } from "../../test-fixtures";
import { useChatWorkspaceLayoutStore } from "../../chatWorkspaceLayout";
import { DraftId } from "../../composerDraftStore";
import { useThreadProjection } from "../../state/entities";
import { ChatWorkspace } from "./ChatWorkspace";

const sources = vi.hoisted(() => ({
  details: null as ReturnType<typeof createEnvironmentThreadDetailAtoms> | null,
  shell: null as Atom.Writable<EnvironmentThreadShell | null> | null,
}));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useNavigate: () => vi.fn(),
}));
vi.mock("../../hooks/useMediaQuery", () => ({ useMediaQuery: () => false }));
vi.mock("../../state/threads", () => ({
  environmentThreadDetails: {
    threadAtom: (...args: Parameters<NonNullable<typeof sources.details>["threadAtom"]>) =>
      sources.details!.threadAtom(...args),
  },
  environmentThreadShells: { threadShellAtom: () => sources.shell! },
}));
vi.mock("../DiffWorkerPoolProvider", () => ({
  DiffWorkerPoolProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../ui/sidebar", () => ({ SidebarInset: "main" }));
vi.mock("../ChatView", () => ({
  default: function Messages(props: {
    environmentId: EnvironmentId;
    threadId: ThreadId;
    routeKind: "draft" | "server";
  }) {
    const thread = useThreadProjection(
      props.routeKind === "draft"
        ? null
        : { environmentId: props.environmentId, threadId: props.threadId },
    );
    return <p>{thread?.projection.messages.map((message) => message.text).join("\n")}</p>;
  },
}));

it.effect("receives new-thread responses without reloading after visiting the unsent draft", () =>
  Effect.gen(function* () {
    const projection = makeThreadProjectionFixture();
    const environmentId = EnvironmentId.make("environment");
    const ref = { environmentId, threadId: projection.thread.id };
    const answered = yield* SubscriptionRef.make<EnvironmentThreadState>({
      ...EMPTY_ENVIRONMENT_THREAD_STATE,
      data: Option.some(projection),
      status: "live",
    });
    let created = false;
    let reads = 0;
    const threadStates = createEnvironmentThreadStateAtoms(
      Atom.runtime(
        Layer.succeed(
          EnvironmentThreads.EnvironmentThreads,
          EnvironmentThreads.EnvironmentThreads.of({
            changes: () =>
              Stream.suspend(() => {
                reads += 1;
                return created
                  ? SubscriptionRef.changes(answered)
                  : Stream.concat(
                      Stream.make({ ...EMPTY_ENVIRONMENT_THREAD_STATE, status: "deleted" as const }),
                      Stream.never,
                    );
              }),
            loadEarlier: () => Effect.succeed({ _tag: "noop" as const }),
            reconcilePendingWork: () => Effect.void,
            saveLatestPage: () => Effect.void,
          }),
        ),
      ),
      { threadShellAtom: () => sources.shell! },
    );
    sources.details = createEnvironmentThreadDetailAtoms(threadStates.stateAtom);
    sources.shell = Atom.make<EnvironmentThreadShell | null>(null);
    const registry = yield* Effect.acquireRelease(
      Effect.sync(() => AtomRegistry.make()),
      (registry) => Effect.sync(() => registry.dispose()),
    );
    useChatWorkspaceLayoutStore.setState({
      paneThreadKeys: [],
      activePaneIndex: 0,
      columns: 1,
      columnWeights: [1],
      rowWeights: [1],
    });
    const workspace = (routeKind: "draft" | "server") => (
      <RegistryContext.Provider value={registry}>
        <ChatWorkspace
          routeThreadRef={ref}
          routePane={{ routeKind, draftId: DraftId.make("draft"), chatViewKey: "draft" }}
        />
      </RegistryContext.Provider>
    );
    const screen = yield* Effect.acquireDisposable(
      Effect.promise(() => render(workspace("draft"))),
    );
    expect(reads).toBe(0);

    created = true;
    yield* Effect.promise(() =>
      act(() =>
        registry.set(sources.shell!, makeThreadFixture({ environmentId, id: ref.threadId })),
      ),
    );
    yield* Effect.promise(() => screen.rerender(workspace("server")));
    const response = "This response appears without a reload";
    const observed = new Promise<void>((resolve) => {
      const stop = registry.subscribe(sources.details!.threadAtom(ref), (thread) => {
        if (thread?.projection.messages.some((message) => message.text === response)) {
          stop();
          resolve();
        }
      });
    });
    yield* SubscriptionRef.update(answered, (state) => ({
      ...state,
      data: Option.some({
        ...projection,
        messages: [
          {
            id: MessageId.make("response"),
            threadId: ref.threadId,
            runId: null,
            nodeId: null,
            role: "assistant" as const,
            text: response,
            streaming: false,
            attachments: [],
            createdBy: "agent" as const,
            creationSource: "provider" as const,
            createdAt: projection.thread.createdAt,
            updatedAt: projection.thread.createdAt,
          },
        ],
      }),
    }));
    yield* Effect.promise(async () => act(() => observed));
    expect(screen.container.querySelector("p")?.textContent).toBe(response);
    expect(reads).toBe(1);
  }),
);
