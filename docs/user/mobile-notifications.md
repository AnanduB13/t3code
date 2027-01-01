# Mobile notifications

Get push alerts, Live Activities, and home-screen widgets on iOS and Android when agents finish, fail, or need your approval or input.

## Prerequisites

- Sign in to **T3 Connect** on both your phone and host machine (direct/Tailscale connections alone do not deliver background push notifications).
- Enable **Publish agent activity** in **Settings → Sharing & access** on the host.
- Enable **Device Notifications** in **Settings → Notifications** on mobile (Android requires Android 7.0+ and Google Play services).

## Live updates and widgets

- **Live progress**: Enable **Live Activity Updates** (iOS), **Agent Live Updates** (Android 16+, check **Live Update Settings** if missing), or **Ongoing Agent Activity** (older Android). Finished results stay visible for up to 15 minutes.
- **Silent live updates (Android 8+)**: Keep **Ongoing agent activity** on and disable **Agent alerts** in Android system notification settings.
- **iOS widget**: Add the **Agent Activity** widget to your Home Screen or Lock Screen (refreshes when you open T3; marks unfinished work stale after 10 minutes).

## Notes

- Alerts appear even while the mobile app is open, and viewing a thread on another device does not silence your phone. A completion alert means the full run finished, not a single tool call.
- Subagents do not send completion alerts; their thread does when it finishes. Side chat alerts start with **Side chat**.
- Force-stopping T3 Code in Android system Settings pauses push delivery until you reopen the app.

## Direct chat notifications

Enable **Direct chat notifications** in **Settings → Notifications** to get alerts for completion, failure, approvals, and questions from environments the phone is connected to, including direct and Tailscale connections, without Firebase or a T3 Connect account. Android builds with progress support also show a quiet ongoing card while work runs.

- Direct notifications need the app's live connection; iOS can suspend it when you leave the app. Use T3 Connect push for delivery while the app is suspended or closed.
- Each environment has one notification owner: linked environments move to cloud push once device registration succeeds, and direct notifications cover the rest. Builds without matching Firebase configuration keep using direct notifications, including over T3 Connect.
- Turning direct notifications off stops their ongoing card without changing cloud notification settings.
