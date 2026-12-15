import * as FileSystem from "effect/FileSystem";
import {
  ChatAttachmentId,
  getProviderAttachmentLimitError,
  type ChatAttachment,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { isSvgAttachment } from "@t3tools/shared/image";

import { attachmentStoragePaths, extractedTextPath } from "../attachmentPaths.ts";
import {
  parseThreadSegmentFromAttachmentId,
  PENDING_ATTACHMENT_THREAD_SEGMENT,
  planAttachmentClaim,
  resolveAttachmentPath,
  resolvePdfTextPath,
} from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import { extractPdfText } from "../pdfTextExtraction.ts";
import * as DocumentText from "../provider/DocumentText.ts";

class PdfTextExtractionFailure extends Schema.TaggedError<PdfTextExtractionFailure>()(
  "PdfTextExtractionFailure",
  { cause: Schema.Defect() },
) {}

export class AttachmentClaimError extends Schema.TaggedError<AttachmentClaimError>()(
  "AttachmentClaimError",
  {
    message: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {}

export const validateAttachmentLimits = Effect.fn("AttachmentClaims.validateAttachmentLimits")(
  function* (attachments: ReadonlyArray<ChatAttachment>) {
    const error = getProviderAttachmentLimitError(attachments);
    if (error) return yield* new AttachmentClaimError({ message: error });
  },
);

export interface ClaimedAttachments {
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly claimedPaths: ReadonlyArray<string>;
}

export function attachmentIsPendingUpload(attachment: ChatAttachment): boolean {
  return parseThreadSegmentFromAttachmentId(attachment.id) === PENDING_ATTACHMENT_THREAD_SEGMENT;
}

/** Remove partial claims only before dispatch, or after proving they were not accepted. */
export const releaseClaimedAttachments = Effect.fn("AttachmentClaims.releaseClaimedAttachments")(
  function* (claimedPaths: ReadonlyArray<string>) {
    if (claimedPaths.length === 0) return;
    const fileSystem = yield* FileSystem.FileSystem;
    yield* Effect.forEach(
      claimedPaths.flatMap(attachmentStoragePaths),
      (path) => fileSystem.remove(path, { force: true }).pipe(Effect.ignore),
      {
        concurrency: 1,
        discard: true,
      },
    ).pipe(Effect.uninterruptible);
  },
);

/**
 * After Dark: providers receive a PDF's text next to its path (see
 * AttachmentPrompt). Extraction is best effort; the PDF itself still reaches
 * the provider when it fails.
 */
const writeExtractedPdfText = Effect.fn("AttachmentClaims.writeExtractedPdfText")(
  function* (input: {
    readonly attachment: ChatAttachment;
    readonly pdfPath: string;
    readonly attachmentsDir: string;
    readonly claimedPaths: Array<string>;
  }) {
    const fileSystem = yield* FileSystem.FileSystem;
    const textPath = resolvePdfTextPath({
      attachmentsDir: input.attachmentsDir,
      attachmentId: input.attachment.id,
    });
    if (textPath === null) return;
    yield* Effect.gen(function* () {
      const bytes = yield* fileSystem.readFile(input.pdfPath);
      const extracted = yield* Effect.tryPromise({
        try: () => extractPdfText(bytes),
        catch: (cause) => new PdfTextExtractionFailure({ cause }),
      });
      yield* fileSystem
        .writeFileString(textPath, extracted.text)
        .pipe(
          Effect.andThen(Effect.sync(() => input.claimedPaths.push(textPath))),
          Effect.uninterruptible,
        );
    }).pipe(
      Effect.catch((cause) =>
        Effect.logWarning(
          "PDF text extraction failed; the original PDF remains available to the provider.",
          { attachmentName: input.attachment.name, cause },
        ),
      ),
    );
  },
);

/**
 * Claims pending uploads into the target thread's attachment store before the
 * command enters the orchestrator.
 * A copy, not a move — the pending file stays behind as the retry source for a
 * failed bootstrap, and the periodic pending sweep reclaims it later.
 */
export const claimPendingAttachments = Effect.fn("AttachmentClaims.claimPendingAttachments")(
  function* (input: {
    readonly threadId: string;
    readonly attachments: ReadonlyArray<ChatAttachment>;
  }) {
    yield* validateAttachmentLimits(input.attachments);
    if (
      new Set(input.attachments.map((attachment) => attachment.id)).size !==
      input.attachments.length
    ) {
      return yield* new AttachmentClaimError({
        message: "Duplicate attachment ids are not allowed.",
      });
    }
    if (!input.attachments.some(attachmentIsPendingUpload)) {
      return { attachments: input.attachments, claimedPaths: [] } satisfies ClaimedAttachments;
    }
    const serverConfig = yield* ServerConfig.ServerConfig;
    const fileSystem = yield* FileSystem.FileSystem;
    const claimedPaths: string[] = [];
    const documents = yield* DocumentText.DocumentText;
    const attachments = yield* Effect.forEach(
      input.attachments,
      (attachment) =>
        Effect.gen(function* () {
          if (!attachmentIsPendingUpload(attachment)) {
            return attachment;
          }
          const claim = planAttachmentClaim({
            attachmentsDir: serverConfig.attachmentsDir,
            threadId: input.threadId,
            attachmentId: attachment.id,
          });
          if (!claim.ok) {
            return yield* new AttachmentClaimError({
              message: `Attachment '${attachment.name}' cannot be sent: ${claim.reason}.`,
            });
          }
          const info = yield* fileSystem.stat(claim.currentPath).pipe(
            Effect.mapError(
              (cause) =>
                new AttachmentClaimError({
                  message: `Attachment '${attachment.name}' cannot be sent: attachment not found.`,
                  cause,
                }),
            ),
          );
          if (Number(info.size) !== attachment.sizeBytes) {
            return yield* new AttachmentClaimError({
              message: `Attachment '${attachment.name}' cannot be sent: stored size does not match.`,
            });
          }
          const normalized: ChatAttachment = {
            ...attachment,
            id: ChatAttachmentId.make(claim.finalId),
            name:
              attachment.type === "file" &&
              isSvgAttachment(attachment) &&
              !/\.svg$/i.test(attachment.name)
                ? `${attachment.name}.svg`
                : attachment.name,
            mimeType: attachment.mimeType.toLowerCase(),
          };
          const expectedPath = resolveAttachmentPath({
            attachmentsDir: serverConfig.attachmentsDir,
            attachment: normalized,
          });
          if (expectedPath !== claim.finalPath) {
            return yield* new AttachmentClaimError({
              message: `Attachment '${attachment.name}' cannot be sent: attachment type does not match the upload.`,
            });
          }
          // Copies isolate edits from the retry source. Keep the uncancellable copy and rollback registration
          // uninterruptible so cleanup always sees completed writes.
          yield* fileSystem.copyFile(claim.currentPath, claim.finalPath).pipe(
            Effect.mapError(
              (cause) =>
                new AttachmentClaimError({
                  message: `Failed to claim attachment '${attachment.name}' for this thread.`,
                  cause,
                }),
            ),
            Effect.andThen(Effect.sync(() => claimedPaths.push(claim.finalPath))),
            Effect.uninterruptible,
          );
          const sidecar = extractedTextPath(claim.currentPath);
          if (yield* fileSystem.exists(sidecar).pipe(Effect.orElseSucceed(() => false))) {
            const finalSidecar = extractedTextPath(claim.finalPath);
            yield* fileSystem.copyFile(sidecar, finalSidecar).pipe(
              Effect.andThen(Effect.sync(() => claimedPaths.push(finalSidecar))),
              Effect.onError(() =>
                fileSystem.remove(finalSidecar, { force: true }).pipe(Effect.ignore),
              ),
              Effect.uninterruptible,
              Effect.ignore,
            );
          } else if (normalized.type === "file" && normalized.mimeType === "application/pdf") {
            yield* writeExtractedPdfText({
              attachment: normalized,
              pdfPath: claim.finalPath,
              attachmentsDir: serverConfig.attachmentsDir,
              claimedPaths,
            });
          } else {
            const extracted = yield* documents.ensure(claim.finalPath);
            if (extracted) claimedPaths.push(extracted);
          }
          return normalized;
        }),
      { concurrency: 1 },
    ).pipe(Effect.onError(() => releaseClaimedAttachments(claimedPaths)));
    return { attachments, claimedPaths } satisfies ClaimedAttachments;
  },
);
