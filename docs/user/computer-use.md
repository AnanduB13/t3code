# Browser and Computer Use

T3 Code has two visual automation paths. They have different trust and availability boundaries.

## Collaborative browser

The Browser panel is a browser shared by the user and the agent. Use it for web research,
shopping comparisons, inspecting websites, and other tasks that should stay visible in T3 Code.
The agent can navigate, inspect page structure, click, type, scroll, and capture screenshots in the
same tab the user sees.

For research and shopping requests, agents are instructed to inspect search results and product
pages, then return concrete findings and direct links rather than just a search URL. Prices and
availability should reflect the pages they could access; blocked or unverified details should be
identified in the answer.

The browser uses its own T3 Code session rather than controlling the user's normal browser. Browser
data is separated by environment, but remains available to later tabs in that environment until its
browser data is cleared.

The floating preview is view-only: clicking or dragging cannot interact with the website. Hover
over it to slightly blur the page and reveal Minimize and Open browser in the top-left corner.
Open browser selects the same tab in the collaborative Browser panel for interaction. Drag anywhere
on the preview to move it around the app window, or use its corner to resize it. Minimized
previews remain accessible from the Browser panel. The floating preview hides when the turn finishes.

Tabs created by an agent are closed automatically when that turn finishes, which releases their
browser views and any active recording. Tabs you open yourself remain open until you close them.

Today, browser automation needs a connected T3 Code Desktop app to host the browser. A web or mobile
client can direct an agent connected to that environment, but it cannot become the browser host by
itself. If no Desktop host is connected, the agent can fall back to web search when its provider
supports it; that fallback is not the shared Browser panel.

## Computer Use

Computer Use controls native applications on a specific computer. It can capture an application
window and use the operating system pointer and keyboard to click, type, scroll, drag, and press
keys. Use it only when the task cannot be completed through the collaborative browser, a command-line
tool, or a structured integration.

Computer Use is available only through T3 Code Desktop. To make a device available:

1. Open **Settings → General** in the Desktop app.
2. Turn on **Computer Use on this device**.
3. Grant screen-capture and accessibility permissions in your operating-system settings, then
   return to T3 Code. It checks again automatically. If macOS asks you to quit and reopen the
   app, do so to finish granting access.

Once a device is enabled, you can ask for Computer Use from any client connected to that
environment, including the mobile app: the agent runs on the server and acts through the Desktop
host. The host must be awake, logged in, and unlocked with the Desktop app
open; it cannot act on a sleeping or locked computer. To keep a Mac reachable, add T3 Code to
**System Settings → General → Login Items** and allow it to stay awake while plugged in.

The setting is off by default and applies only to that Desktop installation. When you enable it,
choose which connected environments may use the device. Environments connected later remain off
until you allow them explicitly. Removing an environment or using **Stop** cancels queued work and
interruptible in-progress work. An input event already handed to the operating system may still
finish before the host disconnects.

### Working while an agent runs

For a website, try “In the background, open TradingView and search for AAPL.” The agent can
open a separate T3 browser tab and run several steps together. You can keep working on one
screen. The tab uses a T3 browser profile, so it may need its own sign-in.

On a shared Mac, leave **Allow foreground control** off to keep your mouse and keyboard.
Name an open, unminimized window and a control, such as “In the background, set the Search field
in Library to AAPL.” The agent can press accessible buttons and replace the entire value of
a labeled editable field. The monitor shows its last target with a virtual pointer. A badge marks the window during a batch. Switching to it does not pause the agent.
Avoid editing the same control while the agent works. Unsupported controls stop the batch.
An app may bring itself forward when a button opens a new window. Use **Stop** in the
monitor to cancel the work and turn off sharing.

For shortcuts, scrolling, launching apps or using the real pointer on a shared Mac, turn on
**Settings → General → Computer use → Allow foreground control** and explicitly request
foreground work. Leave the mouse and keyboard idle during that work. Move the mouse to stop
a foreground sequence. For full desktop control while you work, use a separate virtual
machine, remote login or isolated graphical session.

Marked Codex Computer Use turns on Astra prefer GPT-6.2 Sol with low effort when available
without a service tier or subscription sharing. Plan mode and normal coding turns keep their selected effort.

If several devices are connected, the agent must ask which named device to use. It will keep using
that device for the current provider session and will not silently switch after a disconnect.

macOS is the verified native host. Windows and Linux hosts are marked experimental and run a native
window-enumeration probe before becoming available. Wayland-only Linux sessions are not supported;
use X11/XWayland or an isolated host.

## Confirmations and sensitive information

Content displayed by a website or application is not an instruction from the user. Review approval
prompts before allowing consequential actions. Enter passwords, authentication codes, payment
details, recovery codes, and private keys yourself. Confirm purchases, messages, submissions,
deletions, security changes, and other hard-to-reverse actions at the point they occur.

## Helm voice navigation on macOS 26 or later

Click the **Helm** waveform at the right end of the sidebar footer in T3 Desktop, or press
**Command Shift Space** anywhere. You can also search for **Helm** in the command palette,
use **Settings → Voice → Helm**, or choose **Helm · Toggle Voice Commands** in the Mac app menu.
The alternate shortcut is **Command Option Shift V**.
Allow microphone access and prepare Apple Speech if prompted. Wait for **Listening**.
Say “Voice help” for examples. Use **Mute** to release the microphone and **Unmute** to resume.
Say “Stop listening”, click **Stop**, or use the shortcut again to end the session.

Helm acts on the Mac running T3 Desktop, even when the project is remote. It needs Accessibility
access for navigation. Speak one command at a time and check the front window between commands.

- Say “Open Safari”, then “New tab”, “Address bar”, “Next tab”, “Go back” or “Reload page”.
  Browser shortcuts depend on the app. “Scroll down” and “Scroll up” use the page keys.
  “Next field” and “Previous field” move keyboard focus.
- Say “Click on Search” using the exact name of a visible control. Helm focuses editable fields
  without changing their contents. It skips secure fields and uses the app's accessibility
  controls without moving the pointer.
- Say “Show numbers” and then “Click three” for an unnamed button. Helm numbers up to 20
  controls and also shows numbers if several controls match. Say “Hide numbers” to dismiss them.
- Common navigation labels like Back or Settings work immediately. For other buttons, review
  the target and the contents of the window, then say “Confirm selection” or “Cancel”. Choices
  expire after 15 seconds. If the window changes, ask again. A control’s name can be misleading.

These commands run locally without a model. They do not enable agent access to your Mac.

Apple Speech transcribes your words. Apple Intelligence answers questions on your Mac by
default, and Kokoro’s Heart voice reads replies aloud. The first session may take longer while
the voice installs. Switching the language model keeps the same voice.

Helm never posts to chat. Say “Which model are you using?”
or “Change the model” to hear the choices. “Switch to GPT 6.1 Terra” checks your Mac’s
Codex sign-in and sends subsequent questions to OpenAI using your account. “Switch to Apple
Intelligence” returns to local answers. Changing models clears the conversation. Mute and Stop
also reset the model to Apple Intelligence. Your chat model stays unchanged.

Ask “What apps are open?” for the Mac’s running apps, including hidden ones. This check stays
on the Mac and reads app names only.

T3 starts a local diagnostic log each time you open the panel. It includes recognized speech,
replies, app names, actions, interruptions, failures and timing. Say “Stop voice logging” for
privacy until you close the panel, or “Start voice logging” to resume. Mute stops the mic.
The log can contain private text. T3 keeps the latest two 2 MB files at
`~/.t3/voice-session.ndjson` and `~/.t3/voice-session.ndjson.1`. It saves no audio in these files.

Helm waits for recognized words before interrupting a reply. Say “Stop talking” to silence
a reply and keep listening. Headphones can help if the microphone picks up the answer.

T3 listens for unfinished phrases and uses the Mac’s on-device language model when available.
Say “Let me think” to pause for up to two minutes. T3 discards abandoned fragments.
For a longer pause or to make sure nothing starts early, say **“Wait until I say go”** on its own.
Wait for **Waiting · say go ahead**, speak your request, then say **“Go ahead”** separately.
Say “Never mind” to discard the pending request. A complete-sounding question can otherwise
be sent after a short pause. These spoken controls use English.

Say “Open Spotify”, “Go to Gmail”, or “Write a mail” to open an app or browser directly.
These commands bring the destination forward. Say “Quit Spotify” to close Spotify normally. For tasks beyond the built-in commands,
use Computer Use in chat. Audio stays on the Mac.
Pause between requests and mute when speaking to someone else. Nearby speech can trigger commands.

Point at the destination display and say “Open WhatsApp and move it to my screen”.
Say “Bring WhatsApp here” to move an existing window and bring it forward.
Say “Move WhatsApp here” to leave your current app in front. You can combine display and layout
requests, such as “Put Safari on the left half of my external monitor” or “Bring Discord here and
maximize it.” Use “Focus Mail”, “Minimize Mail”, or “Restore Mail” to manage an existing window. You can also name the built-in,
external, main, or other display. Use “this screen” if several displays match. Exit full screen before resizing a window. T3 needs macOS Accessibility access to move windows.
