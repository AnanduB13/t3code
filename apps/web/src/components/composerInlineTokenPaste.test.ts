import { detectSecretPaste } from "@t3tools/client-runtime/text-paste";
import { ComposerContextId, EnvironmentId } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { importPastedComposerFragment } from "./composerInlineTokenPaste";

it("retains a copied terminal chip when a secret is replaced before import", () => {
  const paste = detectSecretPaste(
    "[Output](t3-context://v1/terminal/source) APP_TOKEN: Bearer test-token-example",
  )!;
  const text = importPastedComposerFragment(
    paste.references(["APP_TOKEN"]),
    {
      version: 1,
      source: { environmentId: EnvironmentId.make("env") },
      records: [
        {
          version: 1,
          kind: "terminal",
          contextId: ComposerContextId.make("source"),
          label: "Output",
          terminalId: "terminal-1",
          terminalLabel: "Terminal 1",
          lineStart: 1,
          lineEnd: 2,
          text: "some output",
        },
      ],
    },
    () => new Map([["source", "imported"]]),
  );
  expect(text).toBe("[Output](t3-context://v1/terminal/imported) APP_TOKEN: Bearer $APP_TOKEN");
});
