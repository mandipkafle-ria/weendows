# Security

## Supported versions

Security fixes are provided for the latest 1.0.x release.

## Reporting a vulnerability

Please do not open a public issue for a security problem. Use GitHub's private vulnerability
reporting:

1. Open <https://github.com/mandipkafle-ria/weendows/security/advisories/new>.
2. Describe the issue, the affected version and the steps to reproduce.
3. Include a proof of concept if it is safe to do so. Never include real API keys or personal
   data.

If private reporting is unavailable, open a minimal public issue that asks the maintainer for a
private contact channel, without disclosing the vulnerability.

This is a free, best-effort project. Expect an initial reply within a few days; there is no paid
support contract or bounty.

## Scope

Reports are especially useful for:

- escaping the widget iframe sandbox or reaching Node.js, the preload bridge or other windows;
- bypassing permission checks, the host allowlist, the private-address block in the network
  proxy, rate limits or size limits;
- path traversal in the `widget://`, `hl-icon://` or `hl-wallpaper://` protocols;
- IPC sender confusion between the settings window, widget shells, popovers and taskbar;
- updater spoofing, downgrade or install without user consent;
- leaking `secrets.json`, API keys, prompts or widget source through logs, diagnostics or
  renderer state;
- unsafe handling of AI output or imported widget/wallpaper files.

Out of scope: findings that require administrator rights, physical access, a compromised
Windows account, or third-party services outside Weendows. The app is unsigned in v1, so
SmartScreen warnings alone are not a vulnerability.

## Security model in one page

- Every widget runs in a sandboxed iframe (`sandbox="allow-scripts"`, opaque origin) served from
  a privileged protocol with a strict CSP. It has no preload, no Node.js and no
  `localStorage`.
- A dedicated Electron session cancels all `http`, `https`, `ws`, `wss` and `ftp` requests and
  denies camera, microphone, geolocation and notification permissions.
- The main process maps `webContents` to a widget id. It never trusts an id sent by a renderer.
  Every IPC handler validates its arguments with zod and checks the sender.
- Widget network access uses Node's HTTPS client with an approved-host allowlist, a custom DNS
  lookup that rejects private and special addresses, redirect re-validation, no cookies, a
  10-second timeout and a 2 MB response cap.
- AI output is treated as hostile text: parsed, size-limited, validated and rendered only inside
  the sandbox. No `eval`, `new Function` or remote scripts.
- The updater runs only in an installed build, obeys the update switch, never downloads or
  installs without explicit user action, and does not run in the portable build.
