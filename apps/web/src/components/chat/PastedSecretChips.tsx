// Adapted from Maria's inline key review in pingdotgg/t3code#57906.
import { maskSecret, variableNameError } from "@t3tools/client-runtime/text-paste";
import * as Redacted from "effect/Redacted";
import { T, useGT, useMessages } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
  EyeIcon,
  EyeOffIcon,
  KeyRoundIcon,
  PencilIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Textarea } from "../ui/textarea";
import type { PendingKey } from "./secretPasteReview";

interface ChipProps {
  readonly items: readonly PendingKey[];
  readonly busy: boolean;
  readonly local: boolean;
  readonly onRemove: (item: PendingKey) => void;
  readonly onPlain: (item: PendingKey) => void;
  readonly onChange: (item: PendingKey) => void;
  readonly onReplace: (item: PendingKey) => void;
  readonly onPaste: (text: string) => boolean;
}

export function PastedSecretChips(props: ChipProps & { compactAction: ReactNode }) {
  const seen = new Set<string>();
  return (
    <div className="flex max-h-[min(30dvh,12rem)] flex-wrap gap-1.5 overflow-y-auto p-0.5">
      {props.items.map((item) => {
        const duplicate = seen.has(item.name);
        seen.add(item.name);
        const warning = duplicate || !Redacted.value(item.value);
        const Icon = warning ? TriangleAlertIcon : KeyRoundIcon;
        return (
          <Popover key={item.id}>
            <PopoverTrigger
              disabled={props.busy}
              render={
                <Button type="button" size="xs" variant={warning ? "warning-outline" : "outline"} />
              }
            >
              <Icon aria-hidden className="text-warning-foreground" />
              <span className="max-w-[min(55vw,14rem)] truncate">{item.name}</span>
              <ChevronDownIcon aria-hidden />
            </PopoverTrigger>
            <PopoverPopup
              side="top"
              align="start"
              width="md"
              padding="compact"
              aria-label={item.name}
            >
              <KeyDetails {...props} item={item} duplicate={duplicate} />
            </PopoverPopup>
          </Popover>
        );
      })}
      {props.compactAction}
    </div>
  );
}

function KeyDetails(props: ChipProps & { item: PendingKey; duplicate: boolean }) {
  const { item, duplicate, busy } = props;
  const gt = useGT();
  const m = useMessages();
  const [revealed, setRevealed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [name, setName] = useState(item.name);
  const error = name === item.name ? null : variableNameError([name]);
  const taken = name !== item.name && props.items.some((key) => key.name === name);
  const rename = () => {
    if (!error && !taken && !busy && name !== item.name) props.onChange({ ...item, name });
  };
  const raw = Redacted.value(item.value);
  const multiline = /[\r\n]/.test(raw);
  const edit = (value: string) => props.onChange({ ...item, value: Redacted.make(value) });
  if (confirming)
    return (
      <div className="space-y-2 text-xs">
        <p>
          <T>The full key will appear in your draft and chat history if you send it.</T>
        </p>
        <div className="flex flex-wrap justify-end gap-1">
          <Button type="button" variant="ghost" size="xs" onClick={() => setConfirming(false)}>
            <T>Cancel</T>
          </Button>
          <Button
            type="button"
            disabled={busy}
            variant="destructive"
            size="xs"
            onClick={() => props.onPlain(item)}
          >
            <T>Paste as is</T>
          </Button>
        </div>
      </div>
    );
  return (
    <div className="space-y-2 text-xs">
      <div className="flex items-center gap-1">
        <Input
          size="compact"
          font="mono"
          aria-label={gt`Key name`}
          autoComplete="off"
          spellCheck={false}
          maxLength={128}
          value={name}
          disabled={busy}
          aria-invalid={Boolean(error) || taken}
          onPaste={(event) => {
            if (props.onPaste(event.clipboardData.getData("text/plain"))) {
              event.preventDefault();
              event.stopPropagation();
            }
          }}
          onChange={(event) => setName(event.currentTarget.value.toUpperCase())}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.stopPropagation();
              rename();
            }
          }}
        />
        {name !== item.name && (
          <Button
            type="button"
            size="xs"
            disabled={Boolean(error) || taken || busy}
            onClick={rename}
          >
            <T>Rename</T>
          </Button>
        )}
      </div>
      {(error || taken) && (
        <p role="alert" className="text-destructive">
          {error ? m(error) : gt`Duplicate key name`}
        </p>
      )}
      <div className="flex items-center gap-1">
        {editing ? (
          multiline && revealed ? (
            <Textarea
              rows={3}
              disabled={busy}
              autoFocus
              aria-label={gt`Secret value`}
              autoComplete="off"
              spellCheck={false}
              value={raw}
              onChange={(event) => edit(event.currentTarget.value)}
            />
          ) : (
            <Input
              size="compact"
              font="mono"
              autoFocus
              autoComplete="off"
              spellCheck={false}
              type={revealed ? "text" : "password"}
              data-1p-ignore
              data-lpignore="true"
              data-bwignore
              aria-label={gt`Secret value`}
              aria-invalid={!raw}
              disabled={busy}
              readOnly={multiline}
              value={multiline ? maskSecret(raw) : raw}
              onFocus={(event) => event.currentTarget.select()}
              onPaste={(event) => {
                const value = event.clipboardData.getData("text/plain");
                if (multiline || /[\r\n]/.test(value)) {
                  event.preventDefault();
                  edit(value);
                }
              }}
              onChange={(event) => edit(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  event.stopPropagation();
                  setEditing(false);
                }
              }}
            />
          )
        ) : (
          <code className="max-h-32 min-w-0 flex-1 overflow-y-auto whitespace-pre-wrap break-all">
            {revealed ? raw : maskSecret(raw)}
          </code>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          disabled={busy}
          aria-label={editing ? gt`Done` : gt`Edit secret value`}
          onClick={() => setEditing(!editing)}
        >
          {editing ? <CheckIcon aria-hidden /> : <PencilIcon aria-hidden />}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={revealed ? gt`Hide secret value` : gt`Show secret value`}
          aria-pressed={revealed}
          onClick={() => setRevealed(!revealed)}
        >
          {revealed ? <EyeOffIcon aria-hidden /> : <EyeIcon aria-hidden />}
        </Button>
      </div>
      {duplicate && (
        <div className="flex flex-wrap items-center justify-between gap-1 text-warning-foreground">
          <T>Duplicate key name</T>
          <Button
            type="button"
            size="xs"
            variant="warning-outline"
            disabled={busy}
            onClick={() => props.onReplace(item)}
          >
            <T>Replace existing</T>
          </Button>
        </div>
      )}
      <p className="text-muted-foreground">
        {props.local
          ? gt`Saved as plain text in the project root. Chat gets the name.`
          : gt`Chat gets the name. Project commands can read the value.`}
      </p>
      <div className="flex flex-wrap justify-between gap-1">
        <Button
          type="button"
          size="xs"
          variant="ghost-destructive"
          disabled={busy}
          onClick={() => props.onRemove(item)}
        >
          <T>Remove</T>
        </Button>
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={busy || !raw}
          onClick={() => setConfirming(true)}
        >
          <T>Paste as is</T>
        </Button>
      </div>
    </div>
  );
}
