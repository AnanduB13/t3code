import {
  pastedSecretReference,
  pastedSecretReferenceFiles,
  pastedSecretsInEdit,
  uniquePastedSecretName,
} from "@t3tools/client-runtime/secret-request";
import {
  detectComposerSecrets,
  maskSecret,
  secretSaveProblem,
  variableNameError,
} from "@t3tools/client-runtime/text-paste";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import * as Redacted from "effect/Redacted";
import { useGT, useMessages } from "gt-react-native";
import { useRef } from "react";

import * as Dialog from "../../components/ui/Dialog";
import type { ComposerEditorProps } from "../../components/ComposerEditor";
import { serverEnvironment } from "../../state/server";
import { startComposerDraftOperation } from "../../state/composerDraftOperations";
import {
  getComposerDraftSnapshot,
  insertComposerDraftText,
  setComposerContextImporting,
} from "../../state/use-composer-drafts";
import { useAtomCommand } from "../../state/use-atom-command";
import { fillPendingSecretRequest } from "./SecretRequestCard";

type ReviewPaste = NonNullable<ComposerEditorProps["onReviewPaste"]>;
type Found = Pick<NonNullable<ReturnType<typeof detectComposerSecrets>>, "secrets" | "text">;

const MAX_PROJECT_VARIABLES = 32;

/**
 * Web's pasted-key popup for the phone. A key waits outside the draft until the user picks where
 * it goes: the native editor hands a paste that may hold one to `reviewPaste` before inserting it,
 * and `reviewEdit` takes back out a key that arrived as an ordinary text change.
 */
export function useSecurePastedKeys(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly draftKey: string;
  /** The environment can keep a key out of chat. */
  readonly canStore: boolean;
  /** The user can answer this thread's secret requests. */
  readonly canFill: boolean;
  /** Also offers to keep a key as a project variable; `local` ones go to `.env.local`. */
  readonly project: { readonly id: ProjectId; readonly local: boolean } | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const storeKey = useAtomCommand(serverEnvironment.storePastedSecret, {
    label: "store pasted secret",
    // Failure causes can contain the key.
    reportFailure: false,
    reportDefect: false,
  });
  const manageVariables = useAtomCommand(serverEnvironment.projectVariables, {
    label: "keep pasted secret in project",
    reportFailure: false,
    reportDefect: false,
  });
  const offering = useRef(false);

  /** Saves each key to a private file; null once the user has left or discarded the draft. */
  const storePrivately = async (found: Found, draftText: string) => {
    const { draftKey } = input;
    const taken = new Set(pastedSecretReferenceFiles(draftText).map((ref) => ref.name));
    const references: string[] = [];
    let failed = false;
    // Holds sends and edits until the keys are saved, as a context import does; leaving or
    // discarding the draft aborts the operation so a late result stays out of it.
    const operation = startComposerDraftOperation(draftKey);
    setComposerContextImporting(draftKey, true);
    const storeAll = async () => {
      for (const secret of found.secrets) {
        const result = await storeKey({
          environmentId: input.environmentId,
          input: { threadId: input.threadId, value: secret.value },
        });
        if (result._tag !== "Success") {
          failed = true;
          continue;
        }
        const name = uniquePastedSecretName(secret.name, taken);
        taken.add(name);
        references.push(pastedSecretReference(name, result.value.file));
      }
    };
    await storeAll().finally(() => {
      setComposerContextImporting(draftKey, false);
      operation.finish();
    });
    return operation.signal.aborted ? null : { references, failed };
  };

  /** Asks for each variable's name, then saves them; null when nothing was saved. */
  const keepInProject = async (found: Found, project: NonNullable<typeof input.project>) => {
    if (found.secrets.length > MAX_PROJECT_VARIABLES) {
      Dialog.alert(gt`Store up to 32 variables at a time.`);
      return null;
    }
    const names: string[] = [];
    for (const secret of found.secrets) {
      const name = await new Promise<string | null>(
        (resolve) =>
          void Dialog.prompt({
            title: gt`Variable name · ${{ mask: maskSecret(secret.value) }}`,
            initialValue: secret.name,
            confirmText: names.length + 1 === found.secrets.length ? gt`Save` : gt`Next`,
            onConfirm: (value) => resolve(value.trim().toUpperCase()),
            onCancel: () => resolve(null),
          }),
      );
      if (!name) return null;
      names.push(name);
      const problem = variableNameError(names);
      if (problem) {
        Dialog.alert(gt`Could not save`, m(problem));
        return null;
      }
    }
    const result = await manageVariables({
      environmentId: input.environmentId,
      input: {
        projectId: project.id,
        action: {
          type: project.local ? "storeLocal" : "store",
          entries: found.secrets.map(({ value }, index) => ({
            name: names[index]!,
            value: Redacted.make(value),
          })),
        },
      },
    });
    if (result._tag !== "Success") {
      Dialog.alert(gt`Could not save project variables`, gt`Check the connection and paste again.`);
      return null;
    }
    if (result.value.problem) {
      Dialog.alert(gt`Could not save`, m(secretSaveProblem(result.value.problem)));
      return null;
    }
    if (result.value.conflict) {
      Dialog.alert(gt`Variable already exists`, gt`Paste again and choose a different name.`);
      return null;
    }
    return names.map((name) => "$" + name);
  };

  /** A lone key answers the agent's pending request, as on web, and never reaches the draft. */
  const answersRequest = (found: Found) => {
    const [only] = found.secrets;
    return (
      input.canFill &&
      only !== undefined &&
      found.secrets.length === 1 &&
      found.text === "" &&
      fillPendingSecretRequest(input.environmentId, input.threadId, only.value)
    );
  };

  const offer = (
    paste: Parameters<ReviewPaste>[0],
    found: Found,
    insert: Parameters<ReviewPaste>[1],
  ) => {
    offering.current = true;
    const done = () => {
      offering.current = false;
    };
    const put = (text: string) => {
      if (getComposerDraftSnapshot(input.draftKey).text !== paste.value) {
        Dialog.alert(gt`Draft changed`, gt`Nothing was pasted.`);
      } else if (text) {
        insert(text);
      }
    };
    const putReferences = (references: readonly string[]) => {
      if (references.length === 0) return put(found.text);
      const before = (paste.value.slice(0, paste.selection.start) + found.text).at(-1);
      const space = before !== undefined && !/\s/u.test(before) ? " " : "";
      put(`${found.text}${space}${references.join(" ")} `);
    };
    const names = found.secrets.map((secret) => secret.name).join(", ");
    const single = found.secrets.length === 1;
    const { project } = input;
    const message = single
      ? gt`${{ names }} looks like a secret. Save it to a private file and the chat shows only its name. The agent's commands can read it for 24 hours.`
      : gt`${{ names }} look like secrets. Save them to private files and the chat shows only their names. The agent's commands can read them for 24 hours.`;
    const projectNote = project?.local
      ? gt`Keep in project writes it to .env.local as plain text.`
      : gt`Keep in project saves it for every agent in this project until you remove it.`;
    Dialog.alert(
      single ? gt`Save this key privately?` : gt`Save these keys privately?`,
      project ? `${message}\n\n${projectNote}` : message,
      [
        {
          text: gt`Paste as text`,
          style: "cancel",
          onPress: () => {
            done();
            put(paste.text);
          },
        },
        ...(project
          ? [
              {
                text: gt`Keep in project`,
                onPress: () =>
                  void keepInProject(found, project)
                    .then((references) => references && putReferences(references))
                    .finally(done),
              },
            ]
          : []),
        {
          text: gt`Save privately`,
          onPress: () =>
            void storePrivately(found, paste.value)
              .then((saved) => {
                if (!saved) return;
                putReferences(saved.references);
                if (saved.failed) {
                  Dialog.alert(
                    gt`Could not save the secret. Try again.`,
                    gt`The key was taken out of your draft. Paste it again to retry.`,
                  );
                }
              })
              .finally(done),
        },
      ],
      { cancelable: true, onDismiss: done },
    );
  };

  /** Whether the paste holds keys that now wait on the user's choice; `insert` pastes the rest. */
  const reviewPaste: ReviewPaste = (paste, insert) => {
    if (!input.canStore && !input.canFill) return false;
    const found = detectComposerSecrets(paste.text);
    if (found === null) return false;
    if (answersRequest(found)) return true;
    if (!input.canStore) return false;
    offer(paste, found, insert);
    return true;
  };

  /** Call after each editor change with the draft text before and after it. */
  const reviewEdit = (previous: string, next: string) => {
    if ((!input.canStore && !input.canFill) || offering.current) return;
    const found = pastedSecretsInEdit(previous, next);
    if (found === null) return;
    const answered = answersRequest(found);
    if (!answered && !input.canStore) return;
    const { draftKey } = input;
    const pasted = next.slice(found.start, found.end);
    // The native editor drops an edit made inside its own change event, so take the key out a
    // frame later, finding it again if another edit moved it first.
    requestAnimationFrame(() => {
      const { text } = getComposerDraftSnapshot(draftKey);
      const start = text === next ? found.start : text.indexOf(pasted);
      if (start < 0) return;
      insertComposerDraftText(draftKey, "", { text, start, end: start + pasted.length });
      if (answered) return;
      const value = getComposerDraftSnapshot(draftKey).text;
      const selection = { start, end: start };
      offer({ value, selection, text: pasted }, found, (replacement) =>
        insertComposerDraftText(draftKey, replacement, { text: value, ...selection }),
      );
    });
  };

  return { reviewPaste, reviewEdit };
}
