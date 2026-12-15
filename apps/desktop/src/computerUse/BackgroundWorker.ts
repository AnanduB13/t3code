import { executeBackgroundRequest, type BackgroundRequest } from "./backgroundActions.ts";

process.once("disconnect", () => process.exit(0));
process.once("message", (request: BackgroundRequest) => {
  void import("@crowecawcaw/xa11y")
    .then((module) => {
      const { App } = (module as unknown as { readonly default?: typeof module }).default ?? module;
      return executeBackgroundRequest(App, request);
    })
    .then(
      (result) => process.send?.({ result }),
      (error: unknown) =>
        process.send?.({ error: error instanceof Error ? error.message : String(error) }),
    );
});
