# Install 2000nl on your phone

Open the [learning app](https://app.2000nl.app/) while online. On the training
overview, look for **Install 2000nl**. If you hid the tip, open **Settings →
About the app**. The browser decides whether to offer a system install dialog.

- **Chrome on Android** — accept the install dialog or use the browser menu to
  add the app to your home screen. A plain shortcut can open a browser tab.
- **Edge on Android** — look for the option to add the app to your phone.
  If only a shortcut is offered, try Chrome for a separate app window.
- **iPhone and iPad** — in Safari, use **Share → Add to Home Screen**. Enable
  **Open as Web App** when offered. You may need to sign in again on first launch.

## Continue a training session

Reopen the app with the same account and browser storage. When a closed
window has left a saved session, 2000nl checks with the server before showing
**Continue training**. Tap it to reopen the exercise. A second window cannot
take over an active session. Recovery needs browser support for Web Locks.
If the previous window is still active, the server cannot confirm the session,
or storage was cleared, the app may offer a fresh start.

You need an internet connection to launch and practise. An open app warns
when the connection drops. Wait for unsent answers to sync before clearing
data. There is no service worker or offline copy of the dictionary.

## Clear local data

Under **Settings → Account**, choose **Remove my data from this device** and
confirm. This signs you out and clears saved training, searches and drafts for
your account in the current browser storage and tab. Pending changes can
block removal. Finish saving in other tabs and close them first. Separate
profiles, other devices and isolated home screen installations have their
own storage. Your server account, progress and connected apps remain intact.

## Maintainer checks

Keep the install name **2000nl** with lowercase Latin **nl** in every
language. Follow the [design guide](https://style-guide.dilum.io/).
From `apps/ui`, regenerate the padded Android launcher icon with
`node scripts/package-android-icon.mjs` after updating its source tile.
Check the circular launcher mask and browser badge on a Pixel.

Use `tests/installManifest.test.ts` for asset dimensions and
`playwright/tests/installed-app.spec.ts` for recovery, installation guidance
and account-specific removal. On a device, start a session, fully close the
app and relaunch from its icon. Confirm the same card returns after one tap.
Also check the back gesture, keyboard, top inset during a network interruption,
reconnection and an app update during practice.
