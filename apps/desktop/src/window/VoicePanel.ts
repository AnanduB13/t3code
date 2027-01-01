import { voiceDestinations } from "@t3tools/client-runtime/voice-navigation";
import { ComputerWindowPlacement } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  screen,
  shell,
  systemPreferences,
} from "electron";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Launch a fixed macOS app from the Electron IPC callback.
import * as NodeChildProcess from "node:child_process";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Retry window discovery while a requested Mac app starts.
import * as NodeTimers from "node:timers";

import { runAccessibilityWorker } from "../computerUse/accessibilityWorker.ts";
import type { VoiceResult } from "../computerUse/voiceActions.ts";
import { voiceNavigationSession } from "./voiceNavigationSession.ts";
import { createMacVoiceSession } from "./voiceRuntime.ts";
import { accessibilityHelp } from "./voiceSession.ts";

const isPlacement = Schema.is(ComputerWindowPlacement);
const shortcuts = ["Command+Shift+Space", "Command+Option+Shift+V"];
let menuToggle: (() => void) | undefined;
export function toggleVoicePanel() {
  menuToggle?.();
}
const destinations = new Map([
  ["gmail", "https://mail.google.com/"],
  ["compose", "https://mail.google.com/mail/?view=cm&fs=1"],
  ["youtube", "https://www.youtube.com/"],
]);
const apps = new Set(voiceDestinations.values());

function floating(width: number, height: number, x: number, y: number) {
  const win = new BrowserWindow({
    width,
    height,
    x,
    y,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    focusable: false,
    type: "panel",
    acceptFirstMouse: true,
    fullscreenable: false,
    hiddenInMissionControl: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  win.setAlwaysOnTop(true, "status");
  win.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true,
    // Otherwise Electron hides the entire app from the Dock, even after the panel closes.
    skipTransformProcessType: true,
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  return win;
}

function render(win: BrowserWindow, html: string) {
  const page =
    '<meta charset="utf-8"><style>body{margin:0;background:#202127f5;color:white;border-radius:18px;font:13px -apple-system;display:flex;align-items:center;justify-content:center;gap:10px;-webkit-app-region:drag}a{color:white;text-decoration:none;background:#ffffff18;padding:8px 12px;border-radius:16px;-webkit-app-region:no-drag}span{width:244px;overflow-wrap:anywhere;line-height:16px}</style>' +
    html;
  void win
    .loadURL("data:text/html;charset=utf-8," + encodeURIComponent(page))
    .then(() => {
      if (!win.isDestroyed()) win.showInactive();
    })
    .catch(() => {});
}

function showNumbers({ bounds, points }: NonNullable<VoiceResult["overlay"]>) {
  const overlay = floating(
    Math.round(bounds.width),
    Math.round(bounds.height),
    Math.round(bounds.x),
    Math.round(bounds.y),
  );
  overlay.setIgnoreMouseEvents(true);
  overlay.setHasShadow(false);
  // Only local numeric coordinates are rendered. Window text never becomes markup.
  const badges = points.map(({ x, y }, i) => `<b style="left:${x}px;top:${y}px">${i + 1}</b>`);
  render(
    overlay,
    "<style>body{background:transparent}b{position:absolute;transform:translate(-50%,-50%);background:#63e5bd;color:#102720;border:1px solid #102720;border-radius:6px;min-width:18px;text-align:center;line-height:18px}</style>" +
      badges.join(""),
  );
  return () => {
    if (!overlay.isDestroyed()) overlay.destroy();
  };
}

export function markControlledWindow(bounds: Electron.Rectangle) {
  const display = screen.getDisplayMatching(bounds).workArea;
  const badge = floating(
    206,
    36,
    Math.max(display.x, Math.min(bounds.x + bounds.width - 215, display.x + display.width - 206)),
    Math.max(display.y, bounds.y + 6),
  );
  badge.setIgnoreMouseEvents(true);
  render(badge, '<b style="color:#ff827d">●</b> T3 controlling this window');
  return () => {
    if (!badge.isDestroyed()) badge.destroy();
  };
}

export function installVoicePanel(owner: BrowserWindow, helperPath: string) {
  const session = createMacVoiceSession(helperPath, app.getName(), () =>
    status("Voice log unavailable"),
  );
  const navigation = voiceNavigationSession(
    runAccessibilityWorker,
    (message) => status(message, false),
    showNumbers,
  );
  let panel: BrowserWindow | undefined;
  let muted = false;
  let windowAction: AbortController | undefined;
  const notify = (state: "listen" | "mute" | "stop") => {
    session.trace("session." + state);
    if (state !== "listen") {
      navigation.dismiss();
      windowAction?.abort();
      session.reset(state === "stop");
    }
    if (!owner.isDestroyed()) owner.webContents.send("voice:state", state);
  };
  const stop = () => {
    if (!panel) return;
    const old = panel;
    panel = undefined;
    old.destroy();
    notify("stop");
  };
  const toggle = () => {
    if (panel) return stop();
    const { x, y, width } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    panel = floating(470, 64, Math.round(x + (width - 470) / 2), y + 14);
    const current = panel;
    panel.once("closed", () => {
      if (panel === current) {
        panel = undefined;
        notify("stop");
      }
    });
    muted = false;
    panel.webContents.on("will-navigate", (event, url) => {
      event.preventDefault();
      if (url === "https://voice.invalid/stop") return stop();
      if (url !== "https://voice.invalid/mute" || !panel) return;
      muted = !muted;
      notify(muted ? "mute" : "listen");
      void panel.webContents.executeJavaScript(
        'document.querySelector("a").textContent=' + JSON.stringify(muted ? "Unmute" : "Mute"),
      );
      status(muted ? "Muted" : "Starting…");
    });
    panel.webContents.once("did-finish-load", () => {
      if (panel !== current) return;
      notify("listen");
      NodeChildProcess.execFile(helperPath, ["warm-turn"], { timeout: 6000 }, () => {});
    });
    render(
      panel,
      '<b style="color:#63e5bd">● Helm</b><span>Starting…</span><a href="https://voice.invalid/mute">Mute</a><a href="https://voice.invalid/stop">Stop</a>',
    );
  };
  const status = (text: string, log = true) => {
    if (log) session.trace("panel.status", text);
    if (panel)
      void panel.webContents
        .executeJavaScript(
          'document.querySelector("span").textContent=' + JSON.stringify(text.slice(0, 80)),
        )
        .catch(() => {});
  };
  const explainPermission = () => {
    navigation.dismiss();
    status("Allow " + app.getName() + " in Privacy & Security → Accessibility");
    owner.webContents.send("voice:feedback", accessibilityHelp(app.getName()));
  };
  const receive = (
    event: Electron.IpcMainEvent,
    kind: string,
    value: string,
    placement?: unknown,
    front?: boolean,
    launch = false,
  ) => {
    if (event.senderFrame !== owner.webContents.mainFrame || typeof value !== "string") return;
    if (kind === "toggle") return toggle();
    if (!panel) return;
    if (kind === "stop") return stop();
    if (muted) return;
    if (kind === "trace") {
      if (
        typeof placement === "string" &&
        /^(?:speech|voice|playback|turn)\.[a-z_]{1,32}$/.test(placement)
      )
        session.trace(placement, value);
      return;
    }
    if (kind === "interrupt") {
      windowAction?.abort();
      navigation.interrupt();
      return session.interrupt();
    }
    if (kind === "dismiss") return navigation.dismiss();
    if (kind === "navigate" && value.length <= 1600) {
      if (!systemPreferences.isTrustedAccessibilityClient(true)) return explainPermission();
      void navigation.navigate(value);
      return;
    }
    if (kind === "status") return status(value);
    if (kind === "move-window") {
      if (
        !isPlacement(placement) ||
        typeof front !== "boolean" ||
        typeof launch !== "boolean" ||
        (launch && (!front || !apps.has(value) || destinations.has(value))) ||
        !/^[\p{L}\p{N}][\p{L}\p{N} '’+.-]{0,59}$/u.test(value)
      )
        return status("Check app name");
      if (!systemPreferences.isTrustedAccessibilityClient(true)) return explainPermission();
      session.trace(
        "action.window",
        JSON.stringify({
          app: value,
          display: placement.display,
          layout: placement.layout,
          front,
          launch,
        }),
      );
      windowAction?.abort();
      windowAction = new AbortController();
      const { signal } = windowAction;
      const move = (attempt = 0) => {
        if (signal.aborted) return;
        NodeChildProcess.execFile(
          helperPath,
          [
            "move-window",
            value,
            placement.display,
            placement.layout,
            front ? "front" : "background",
          ],
          { timeout: 5000, signal },
          (error, output) => {
            if (signal.aborted) return;
            const result = output.trim();
            if (
              !error &&
              launch &&
              attempt < 8 &&
              (result.startsWith("Not open ·") || result === "No unique window")
            ) {
              // oxlint-disable-next-line effecttsgo/global-timers -- Launch Services can return before the app publishes its first window. The abort signal guards each retry.
              NodeTimers.setTimeout(() => move(attempt + 1), 200);
              return;
            }
            session.trace("action.window_result", error ? String(error.code) : result);
            if (result === "Allow Accessibility") return explainPermission();
            status(error ? "Move failed" : result.replace(/^OK:/, "") || "Move unconfirmed");
          },
        );
      };
      if (launch) {
        NodeChildProcess.execFile(
          "/usr/bin/open",
          ["-a", value],
          { timeout: 5000, signal },
          (error) => {
            if (signal.aborted) return;
            if (error) return status("App unavailable");
            move();
          },
        );
      } else move();
      return;
    }
    if (kind !== "open") return;
    session.trace("action.open", value);
    if (value === "quit-spotify") {
      // Request a normal quit only for an existing Spotify instance. Never force termination.
      const script = `
        ObjC.import("AppKit");
        function run() {
          const matches=$.NSRunningApplication.runningApplicationsWithBundleIdentifier("com.spotify.client");
          // JavaScript for Automation bridges NSUInteger to a string on macOS.
          const count=Number(matches.count);
          if (count===0) return "Spotify already closed";
          if (count!==1) return "Multiple Spotify instances";
          const spotify=matches.objectAtIndex(0);
          if (!spotify.terminate) return "Quit declined";
          for(let i=0;i<30&&!spotify.terminated;i++) $.NSThread.sleepForTimeInterval(0.1);
          return spotify.terminated ? "Spotify closed" : "Check Spotify";
        }`;
      NodeChildProcess.execFile(
        "/usr/bin/osascript",
        ["-l", "JavaScript", "-e", script],
        { timeout: 5000 },
        (error, output) => {
          if (panel && !muted) status(error ? "Check Spotify" : output.trim());
        },
      );
      return;
    }
    const url = destinations.get(value);
    const current = panel;
    if (url)
      void shell.openExternal(url).then(
        () => {
          if (panel === current && !muted) session.trace("action.dispatched", value);
        },
        () => {
          if (panel === current && !muted) status("Could not open browser");
        },
      );
    else if (apps.has(value))
      NodeChildProcess.execFile("/usr/bin/open", ["-a", value], (error) => {
        if (panel !== current || muted) return;
        if (error) status("App unavailable");
        else session.trace("action.dispatched", value);
      });
  };
  menuToggle = toggle;
  const registered = shortcuts.filter((key) => globalShortcut.register(key, toggle));
  const valid = (event: Electron.IpcMainInvokeEvent, words: unknown): words is string =>
    !!panel &&
    !muted &&
    event.senderFrame === owner.webContents.mainFrame &&
    typeof words === "string" &&
    words.length > 0 &&
    words.length <= 1600;
  owner.webContents.ipc.handle("voice:unfinished", (event, words: unknown) => {
    if (!valid(event, words)) return false;
    const { kind } = session.classify(words);
    if (
      kind === "identity" ||
      kind === "apps" ||
      kind === "help" ||
      kind === "greeting" ||
      kind === "permission"
    )
      return "ready";
    if (kind !== "question") return false;
    return new Promise<boolean>((resolve) => {
      const child = NodeChildProcess.execFile(
        helperPath,
        ["unfinished"],
        { timeout: 1400 },
        (error, output) => resolve(!error && output.trim() === "WAIT"),
      );
      child.stdin?.on("error", () => resolve(false));
      child.stdin?.end(words);
    });
  });
  owner.webContents.ipc.handle("voice:answer", (event, words: unknown) =>
    valid(event, words) ? session.ask(words) : "",
  );
  ipcMain.on("voice:command", receive);
  owner.webContents.on("did-start-navigation", (_event, _url, inPlace, main) => {
    if (main && !inPlace) stop();
  });
  owner.webContents.on("render-process-gone", stop);
  owner.once("closed", () => {
    stop();
    if (menuToggle === toggle) menuToggle = undefined;
    for (const key of registered) globalShortcut.unregister(key);
    ipcMain.off("voice:command", receive);
  });
}
