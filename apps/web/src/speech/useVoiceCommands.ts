import { useStableCallback } from "../hooks/useStableCallback";
import { useEffect } from "react";
import workletUrl from "./pcmWorklet.ts?worker&url";
import { utteranceDetector, voiceShortcutSession, voiceWindowMove } from "./voiceCommands";

const composers = new Set<{ owner: string; send: (text: string) => boolean }>();

export function useVoiceCommands(owner: string, submit: (text: string) => boolean) {
  const dispatch = useStableCallback(submit);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Register this chat only while its composer is mounted.
  useEffect(() => {
    const send = { owner, send: dispatch };
    composers.add(send);
    return () => {
      composers.delete(send);
    };
  }, [owner, dispatch]);
}

export function useVoiceListener() {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Bind the native shortcut and release microphone tracks on teardown.
  useEffect(() => {
    const bridge = window.desktopBridge?.voiceControl;
    const speech = window.desktopBridge?.appleSpeech;
    if (!bridge || !speech) return;
    let generation = 0;
    let stream: MediaStream | undefined;
    let context: AudioContext | undefined;
    let active = false;
    function release() {
      generation++;
      stream?.getTracks().forEach((track) => track.stop());
      stream = undefined;
      void context?.close();
      context = undefined;
    }
    const listen = async (id: number) => {
      const prepared = await speech.prepare(
        window.desktopBridge?.getPreferredSystemLanguages?.()[0] ?? navigator.language,
      );
      if (id !== generation) return;
      if (!prepared.ok) throw new Error("Apple Speech unavailable");
      const mic = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      if (id !== generation) {
        mic.getTracks().forEach((track) => track.stop());
        return;
      }
      stream = mic;
      const audio = new AudioContext();
      context = audio;
      await audio.audioWorklet.addModule(workletUrl);
      if (id !== generation) return;
      await audio.resume();
      if (id !== generation) return;
      const node = new AudioWorkletNode(audio, "t3-pcm-capture", { channelCount: 1 });
      const detect = utteranceDetector();
      const shortcut = voiceShortcutSession();
      let pending = Promise.resolve();
      node.port.onmessage = ({ data }) => {
        if (id !== generation || !(data instanceof Float32Array)) return;
        const samples = detect(data);
        if (!samples) return;
        const target = composers.size === 1 ? [...composers][0] : undefined;
        pending = pending
          .then(async () => {
            if (id !== generation) return;
            bridge.send("status", "Recognizing…");
            const result = await speech.transcribe({
              locale: prepared.value,
              pcm: new Uint8Array(samples.buffer),
            });
            if (id !== generation) return;
            const text = result.ok ? result.value.trim() : "";
            if (!text) {
              bridge.send("status", "Try again · listening");
              return;
            }
            const action = shortcut(text, performance.now());
            if ("askForApp" in action) {
              bridge.send("status", "Which app?");
              return;
            }
            const move = voiceWindowMove(text);
            if (move && bridge.arrangeWindow) {
              bridge.send("status", "Window · " + move.app);
              bridge.arrangeWindow(
                move.app,
                { display: move.display, layout: move.layout },
                move.front,
              );
              return;
            }
            const destination = action.destination;
            if (destination) bridge.send("open", destination);
            else if (
              !target ||
              !composers.has(target) ||
              composers.size !== 1 ||
              !target.send(text)
            ) {
              bridge.send("status", target ? "Check chat or draft" : "Open one chat");
              return;
            }
            bridge.send("status", destination ? "Listening…" : "Sent to chat · listening");
          })
          .catch(() => {
            if (id === generation) bridge.send("status", "Try again · listening");
          });
      };
      audio.createMediaStreamSource(mic).connect(node);
      node.connect(audio.destination);
      node.port.postMessage("start", []);
      bridge.send("status", "Listening…");
    };
    const unsubscribe = bridge.subscribe((state) => {
      release();
      active = state !== "stop";
      const id = generation;
      if (state === "listen")
        void listen(id).catch(() => {
          if (id !== generation) return;
          release();
          bridge.send("status", "Check mic / Apple Speech");
        });
    });
    return () => {
      unsubscribe();
      release();
      if (active) bridge.send("stop", "");
    };
  }, []);
}
