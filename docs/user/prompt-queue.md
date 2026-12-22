# Queuing follow-up prompts

When an agent is working, sending another prompt adds it to that thread's prompt queue. Prompts run
in order after the active turn finishes successfully. Stopping a turn or a failed response pauses
its queued follow-ups without discarding them. Continue resumes unfinished work; use Send now on
a queued prompt to run that prompt instead. You can also explicitly resume the queue.

Once a prompt is accepted into the queue, the composer is ready for the next one. You can keep
adding prompts while the agent works; there is no fixed limit on the number of queued prompts.

Use the controls beside a queued prompt to edit its text, remove it, or steer it into the active
turn. Steer selects only that prompt by default. If several prompts are queued, choose which ones
to include before sending. Selected prompts are sent together in queue order; unselected prompts
stay queued in their original order. Cancel closes the selection without sending anything.

Drag the handle at the start of a prompt to change the order. Queue changes are stored by the
environment, so the same order and edits remain after a refresh or reconnect.

On your phone, the first two queued prompts show above the message box. With three or more, a small
**queued** button takes their place; tap it to open the whole list. In either place:

- Tap a prompt's text to edit it in the message box, where **+** adds photos and files. Send it to
  put it back in its place in the queue.
- Drag a prompt by its number to change the order.
- Touch and hold a prompt for the rest of its actions.

Press Esc while an agent is working to stop the turn, just like Stop. A prompt that starts a fresh
session or asks for a structured result can't steer into the running turn; steering it moves it to
the front of the queue so it runs as soon as the turn ends.

Images and PDFs stay attached while a prompt waits. Their previews or file icons appear beside the
queued prompt and the files are sent with it when that prompt runs.
