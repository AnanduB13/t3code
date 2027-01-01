import { executeBackgroundRequest, type BackgroundRequest } from "./backgroundActions.ts";

import { runVoiceAction, type VoiceRequest } from "./voiceActions.ts";

process.once("disconnect", () => process.exit(0));
process.once("message", (request: BackgroundRequest | VoiceRequest) => {
  void import("@crowecawcaw/xa11y")
    .then(async (module) => {
      const { App, inputSim } =
        (module as unknown as { readonly default?: typeof module }).default ?? module;
      if ("navigation" in request)
        return runVoiceAction(request, () => App.foreground({ timeout: 0 }), inputSim);
      return executeBackgroundRequest(App, request);
    })
    .then(
      (result) => process.send?.({ result }),
      (error: unknown) =>
        process.send?.({ error: error instanceof Error ? error.message : String(error) }),
    );
});
