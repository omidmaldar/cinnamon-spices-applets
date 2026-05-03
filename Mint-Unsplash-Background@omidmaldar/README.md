# Mint Unsplash Background

Change your Mint desktop wallpaper with a single click.

## Features
* One click on the applet fetches and applies a brand-new random wallpaper
  from a pool of curated photos. No API key, no account, no sign-up.
* Nothing to configure. If you ever want a different display style
  (Scaled, Centered, Stretched, Spanned), set it once in Cinnamon's
  Backgrounds settings — the applet respects your choice.
* **About this wallpaper** — right-click and choose *About this wallpaper*
  to open a small panel with the photographer's name, the image dimensions,
  and a button to view the photo's source page. Attribution is fetched
  automatically a moment after the wallpaper appears.
* **Go back to previous wallpaper** — right-click to revert to the wallpaper
  that was active right before your last click. Attribution goes back in
  sync with it.
* **Restore original wallpaper** — right-click and choose *Restore original*
  to go back to the wallpaper you had set just before you clicked the applet
  for the very first time. In other words: whatever you had before letting
  this applet touch anything.
* Images are fetched at the resolution of your primary monitor, so they look
  sharp on HiDPI displays.
* Non-blocking: the download runs asynchronously; the panel never freezes.
* Offline and error states show a notification instead of failing silently.
* Runtime files live in your user cache directory, not the applet install
  folder.

## Install
Install through *Cinnamon Settings → Applets → Download*, or manually copy
the `Mint-Unsplash-Background@omidmaldar` folder into
`~/.local/share/cinnamon/applets` and enable the applet.

## Upgrading from version 1.x
Version 2.0 is a drop-in upgrade. The UUID is unchanged, so Cinnamon's
built-in *Update installed applets* replaces the files in place — no
reinstall, no panel re-arrangement. Your current desktop wallpaper is
migrated to the cache dir automatically on first launch so it survives
future updates.

Heads up: *Restore original wallpaper* can only remember the wallpaper that
was active *the first time you click the applet on version 2*. Version 1
did not persist that information, so if you were already a version 1 user,
whatever wallpaper you originally had before ever installing the applet is
not recoverable — the best anchor version 2 can offer is the wallpaper
active at the moment of your first click after the upgrade.

## Compatibility
Works on every currently-supported Linux Mint release — Mint 19 (Cinnamon
4.x) through Mint 22+ (Cinnamon 6.x) — and supports both `libsoup 2`
(older Mint) and `libsoup 3` (Mint 21+). Any kernel version is fine: the
applet runs inside the Cinnamon process and never talks to the kernel
directly.

## Philosophy
Intentionally manual. No timers, no auto-refresh, no phoning home on a
schedule. You click when you want a refreshment — nothing else.

## Credits
Images are provided by [Lorem Picsum](https://picsum.photos). All rights
remain with their respective owners.

© 2019 – 2026
