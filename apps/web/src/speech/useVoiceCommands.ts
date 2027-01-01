import { voiceNavigation } from "@t3tools/client-runtime/voice-navigation";
import { useEffect } from "react";
import workletUrl from "./pcmWorklet.ts?worker&url";
import { utteranceDetector, voiceDestination, voiceWindowMove } from "./voiceCommands";
import { voiceSentences, voiceSpeaker } from "./voiceReply";
import { macVoiceStream } from "./voiceSynthesis";
import { createVoiceTurn } from "./voiceTurn";

export function useVoiceListener() {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Bind the native shortcut and release microphone tracks on teardown.
  useEffect(() => {
    const bridge = window.desktopBridge?.voiceControl;
    const speech = window.desktopBridge?.appleSpeech;
    if (!bridge || !speech) return;
    let feedback: ((message: string) => void) | undefined;
    const offFeedback = bridge.onFeedback?.((message) => feedback?.(message));
    let resetConversation: (() => void) | undefined;
    let generation = 0;
    let stream: MediaStream | undefined;
    let context: AudioContext | undefined;
    let active = false;
    function release() {
      generation += 1;
      resetConversation?.();
      resetConversation = undefined;
      feedback = undefined;
      stream?.getTracks().forEach((track) => track.stop());
      stream = undefined;
      void context?.close();
      context = undefined;
    }
    const listen = async (id: number) => {
      const status = (value: string) => bridge.send("status", value);
      const trace = (event: string, detail: string) => {
        if (id === generation) bridge.trace?.(event, detail);
      };
      const speaker = voiceSpeaker(macVoiceStream(trace), status, trace);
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
      let replyId = 0;
      function silence() {
        replyId += 1;
        bridge?.interrupt?.();
        speaker.stop();
      }
      feedback = (message) => speaker.say([message]);
      const turn = createVoiceTurn(
        (text) => {
          trace("turn.submitted", text);
          const navigation = voiceNavigation(text);
          if (navigation?.kind === "stop") return bridge.send("stop", "");
          if (navigation) {
            if (!bridge.navigate) return status("Update Mac app");
            bridge.navigate(text);
            return;
          }
          bridge.dismiss?.();
          const move = voiceWindowMove(text);
          const destination = voiceDestination(text);
          if (move && bridge.arrangeWindow) {
            status("Window · " + move.app);
            bridge.arrangeWindow(
              move.app,
              { display: move.display, layout: move.layout },
              move.front,
              move.launch,
            );
            return;
          }
          if (destination) {
            bridge.send("open", destination);
            status("Listening…");
            return;
          }
          if (!bridge.answer) return status("Update Mac app");
          status("Answering…");
          replyId += 1;
          const request = replyId;
          void bridge
            .answer(text)
            .catch(() => "")
            .then((answer) => {
              if (request !== replyId || id !== generation) return;
              if (!answer) return status("No voice answer");
              speaker.say(voiceSentences()(answer, true));
            });
        },
        status,
        bridge.unfinished,
        bridge.dismiss,
        silence,
      );
      let revision = 0;
      let utterance = 0;
      let failedSegment = -1;
      let chunkedSegment = -1;
      let pending = Promise.resolve();
      let echo = speaker.captureEcho();
      const recognize = (samples: Float32Array, continued: boolean) => {
        const session = revision;
        const segment = utterance;
        const isEcho = echo;
        if (continued) chunkedSegment = segment;
        const current = () => id === generation && session === revision;
        pending = pending
          .then(async () => {
            if (!current() || segment === failedSegment) return;
            if (!speaker.busy()) status("Recognizing…");
            const started = performance.now();
            const result = await speech.transcribe({
              locale: prepared.value,
              voice: true,
              pcm: new Uint8Array(samples.buffer),
            });
            if (!current()) return;
            if (!result.ok) throw new Error(result.code);
            const text = result.value.trim();
            if (!text || isEcho(text)) {
              if (continued || segment === chunkedSegment) throw new Error("Missing speech chunk");
              trace(text ? "speech.echo" : "speech.empty", String(Math.round(samples.length / 16)));
              if (!speaker.busy() && segment === utterance) status("Listening…");
              turn.hear("", false, segment !== utterance);
              return;
            }
            trace("speech.transcript", text);
            trace("speech.transcription_ms", String(Math.round(performance.now() - started)));
            turn.hear(text, continued, segment !== utterance);
          })
          .catch((error) => {
            if (!current()) return;
            trace(
              "speech.failed",
              error instanceof Error ? error.message.slice(0, 100) : "transcription",
            );
            // Never execute the remaining tail of a command whose first words were lost.
            failedSegment = segment;
            turn.failed(segment === chunkedSegment);
          });
      };
      const detector = () =>
        utteranceDetector(
          () => {
            utterance += 1;
            trace("speech.started", String(utterance));
            echo = speaker.captureEcho();
            turn.pause();
            if (!speaker.busy()) status("Listening…");
          },
          (samples) => recognize(samples, true),
        );
      let detect = detector();
      resetConversation = () => {
        revision += 1;
        silence();
        turn.clear();
        detect = detector();
      };
      node.port.onmessage = ({ data }) => {
        if (id !== generation || !(data instanceof Float32Array)) return;
        const samples = detect(data);
        if (samples) recognize(samples, false);
      };
      audio.createMediaStreamSource(mic).connect(node);
      node.connect(audio.destination);
      node.port.postMessage("start", []);
      bridge.send("status", "Listening · try “Voice help”");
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
      offFeedback?.();
      release();
      if (active) bridge.send("stop", "");
    };
  }, []);
}
