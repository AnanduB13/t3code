import { detectSecretPaste, variableNameError } from "@t3tools/client-runtime/text-paste";
import * as Redacted from "effect/Redacted";
import { describe, expect, it } from "vite-plus/test";

import {
  finishSecretReview,
  queueSecretPaste,
  secretPasteText,
  type SecretPasteReview,
} from "./secretPasteReview";

const paste = (id: string, prompt = "", start = prompt.length, end = start) => ({
  id,
  detected: detectSecretPaste("sk_test_example_token_" + id)!,
  fragment: null,
  projectId: null,
  selection: { start, end },
  bypassAutoAttachment: false,
  prompt,
  target: "thread",
});

function save(pending: SecretPasteReview[], id: string) {
  const row = pending.find((item) => item.id === id)!;
  const next =
    row.prompt.slice(0, row.selection.start) +
    secretPasteText(row, true) +
    row.prompt.slice(row.selection.end);
  return { next, pending: finishSecretReview(pending, id, next) };
}

describe("secret paste review", () => {
  it("separates a new reference from saved names on both sides of the caret", () => {
    const pending = queueSecretPaste([], paste("next", "$FIRST_KEY OTHER_TOKEN=$OTHER_TOKEN", 11));
    expect(save(pending, "next").next).toBe(
      "$FIRST_KEY $STRIPE_SECRET_KEY OTHER_TOKEN=$OTHER_TOKEN",
    );
    const last = queueSecretPaste([], paste("last", "$FIRST_KEY"));
    expect(save(last, "last").next).toBe("$FIRST_KEY $STRIPE_SECRET_KEY");
  });

  it("preserves in-flight edits and dismisses just the selected paste", () => {
    const [first] = queueSecretPaste([], paste("first"));
    const edited = {
      ...first!,
      detected: first!.detected.withValue(0, Redacted.make("corrected-example")),
      names: ["MY_KEY"],
      saving: true,
    };
    const pending = queueSecretPaste([edited], paste("second"));
    expect(pending.map((row) => row.id)).toEqual(["second", "first"]);
    expect(finishSecretReview(pending, "second")).toEqual([edited]);
    expect(secretPasteText(edited, true)).toBe("$MY_KEY");
    expect(secretPasteText(edited, false)).toBe("corrected-example");
    expect(JSON.stringify(pending)).not.toContain("corrected-example");
  });

  it.each(["first", "second"])("keeps the paste order when saving %s first", (id) => {
    const one = queueSecretPaste([], paste("first", "Use this!", 4, 8));
    const both = queueSecretPaste(one, paste("second", "Use this!", 4, 8));
    expect(variableNameError(both.flatMap((row) => row.names))).toBeNull();
    const { pending } = save(both, id);
    expect(save(pending, pending[0]!.id).next).toBe("Use $STRIPE_SECRET_KEY $STRIPE_SECRET_2_KEY!");
  });

  it("keeps a third row between two references saved out of order", () => {
    const one = queueSecretPaste([], paste("first"));
    const two = queueSecretPaste(one, paste("second"));
    const three = queueSecretPaste(two, paste("third"));
    const first = save(three, "third");
    const next = save(first.pending, "first");
    expect(save(next.pending, "second").next).toBe(
      "$STRIPE_SECRET_KEY $STRIPE_SECRET_2_KEY $STRIPE_SECRET_3_KEY",
    );
  });

  it("shifts a later caret after replacing a different selection", () => {
    const one = queueSecretPaste([], paste("first", "old and ", 0, 3));
    const both = queueSecretPaste(one, paste("second", "old and "));
    const { pending } = save(both, "first");
    expect(save(pending, "second").next).toBe("$STRIPE_SECRET_KEY and $STRIPE_SECRET_2_KEY");
  });
});
