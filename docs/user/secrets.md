# Secrets

Keep credentials in 1Password instead of storing raw values in T3 Code, and let agents request one-off secrets in a private card instead of chat history.

> Note: **Settings → Secrets** is in preview and may not appear in every build. In-thread secret request cards from agents work everywhere.

## Connect 1Password

Install and sign in to the [1Password CLI](https://developer.1password.com/docs/cli/) (`op`) on the **T3 Code server machine**. On headless or remote servers, use a [1Password service account](./secrets-1password-service-account.md) or [1Password Connect](./secrets-1password-connect.md) so `op` doesn't wait for desktop approval.

1. Open **Settings → Secrets → Add provider** (configured per environment).
2. Enter a name and the 1Password account shorthand, sign-in address (without `https://`), or ID from `op account list`.

## Use secret references

Credential fields in Settings (provider env vars, source control tokens, usage keys, device host tokens) include a source picker: choose **Value** for a literal value or select your 1Password provider and paste a reference like `op://vault/item/field`.

- Click the check button to verify a reference immediately.
- T3 Code reads secrets on demand (e.g. when starting a provider). If 1Password is locked, unlock it on the server and click **Refresh** in **Settings → Providers**.
- Removing a secret provider clears fields referencing it in T3 Code without touching 1Password.

## When an agent asks for a secret

When an agent calls `request_secret`, T3 Code displays a private card in the thread (web, desktop, and mobile) instead of asking you to paste into chat.

- Enter a value (or pick a 1Password reference if configured and permitted) and click **Save securely**, or **Decline**.
- Values never appear in conversation history. For T3 tools, the secret is passed directly without exposing it to the agent; for shell commands, the card tells you that the value is written to a private temporary file readable by the agent's commands for ~24 hours.

## When you paste API keys

Recognized keys, passwords, tokens, connection strings and private keys stay out of your draft, even in the middle of a longer paste. On web and desktop they appear as chips below it. Other text stays in the draft, so check it before sending: detection can miss unfamiliar formats. Older servers paste everything as text.

- Select a chip to check the value, rename it or remove it. If two keys have the same name, rename one or choose **Replace existing** on the duplicate.
- Choose **Secure key** or **Secure all** to save each key in a private file on the server. The agent can read the files for about 24 hours. Review your message before sending. It includes the names and file references. To switch machines, remove those references from the draft and secure the keys again on the new machine.
- **Keep in project**, in a chip's menu, saves the key as a [project variable](#project-variables) instead.
- **Paste as is** puts the full key in your draft after confirmation. **Ctrl+Shift+V** (**Cmd+Shift+V** on macOS) skips detection entirely.
- In the mobile app, choose **Save privately**, **Keep in project** or **Paste as text** when it asks.
- If the agent is asking for a secret, pasting a single key fills an empty hidden field on that request. You still choose whether to save it.
- If a question requires a minimum number of selections, pasted keys stay in your thread draft. Review them after you answer the question.

## Project variables

A key you keep in a project is available to every agent T3 Code starts there, from its next run
until you remove it. The message names it, for example `$OPENROUTER_API_KEY`, instead of showing
the value. Names must be uppercase and end like a credential, such as `API_KEY` or `DB_PASSWORD`.

- T3 Code encrypts the values on the project's server. Commands can still print them, so only keep values you trust the project to use. Shared OpenCode 2 servers and external provider servers don't receive them.
- To see or remove names, open **Settings → Projects**, select the project, and choose **Manage** under **Project variables**. Running commands keep their environment until they exit.
- To write new keys to `.env.local` in the project root instead, choose **.env.local (plain text)** there. Git must ignore the file and it must be untracked. Your app needs to load it, and anyone with file access can read it. Edit or remove these values in the file. Switching back to **T3 (encrypted)** leaves them in place.
