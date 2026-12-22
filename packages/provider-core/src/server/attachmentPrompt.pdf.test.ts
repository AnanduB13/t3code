// oxlint-disable effecttsgo/node-builtin-import -- The prompt reads text the claim step wrote to disk.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { ChatAttachmentId, ChatFileAttachment } from "@t3tools/contracts";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { providerMessageTextWithAttachmentPaths } from "./attachmentPrompt.ts";

it.effect("inlines a claimed PDF's extracted text after its path", () =>
  Effect.gen(function* () {
    const attachmentsDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-pdf-prompt-"));
    try {
      const attachment = ChatFileAttachment.make({
        id: ChatAttachmentId.make("thread-a-00000000-0000-4000-8000-000000000001"),
        type: "file",
        name: "spec.pdf",
        mimeType: "application/pdf",
        sizeBytes: 10,
      });
      const textPath = NodePath.join(attachmentsDir, `${attachment.id}.pdf.txt`);
      const resolveAttachmentPath = () => NodePath.join(attachmentsDir, `${attachment.id}.pdf`);
      NodeFS.writeFileSync(textPath, "Page one text");

      const text = yield* providerMessageTextWithAttachmentPaths({
        text: "Summarize this",
        attachments: [attachment],
        resolveAttachmentPath,
      });
      assert.include(text, `(text extracted to: ${textPath})`);
      assert.include(text, '<attached_pdf name="spec.pdf">\nPage one text\n</attached_pdf>');

      NodeFS.rmSync(textPath);
      const withoutText = yield* providerMessageTextWithAttachmentPaths({
        text: "Summarize this",
        attachments: [attachment],
        resolveAttachmentPath,
      });
      assert.notInclude(withoutText, "attached_pdf");
      assert.include(withoutText, '[Attached file "spec.pdf" is saved at:');
    } finally {
      NodeFS.rmSync(attachmentsDir, { recursive: true, force: true });
    }
  }),
);
