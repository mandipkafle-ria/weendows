# Weendows

Weendows turns the Windows desktop into a calm, phone-style homescreen. Widgets sit on the
desktop, an app grid and iPhone-style bundles keep shortcuts together, wallpapers can be static,
slideshow or live, and AI-assisted widget creation uses your own API key. It runs above the
wallpaper and never replaces explorer.exe, the taskbar or the Start menu.

Weendows is local-first, account-free and MIT licensed. Windows 10 22H2 and Windows 11 are
supported.

## Features

- **Widgets:** 27 built-in designs, drag, resize, snap to an 8 px grid, lock, opacity,
  multi-monitor restore, edit-mode hotkey and tray controls.
- **AI widgets:** describe a widget, preview it in the sandbox, approve its permissions and
  place it. Gemini and OpenAI-compatible providers work with your own key. The key is stored
  with Electron `safeStorage` and is never shown again.
- **App grid and bundles:** scan Start-menu apps, drag apps into a grid, merge apps into a
  bundle and open bundles in an iPhone-style popover.
- **Wallpapers:** static images, slideshows and live MP4/WebM or HTML wallpapers, with automatic
  pause for fullscreen apps and battery mode.
- **Desktop extras:** optional taskbar replacement, cursor packs, themes, safe mode, crash
  recovery and a first-run onboarding flow.
- **Security:** widget code runs in a sandboxed iframe with no Node.js access, no preload and a
  strict CSP. Network access goes through a host allowlist and a private-address-blocking proxy.

## Install

1. Open [Releases](https://github.com/mandipkafle-ria/weendows/releases).
2. Download `Weendows-Setup-<version>.exe` for the per-user installer, or
   `Weendows-Portable-<version>.exe` to run without installing.
3. Run the file. The installer asks for no administrator rights and installs under your user
   profile.

No account is required. AI features are optional.

### SmartScreen warning

Weendows v1 is not code-signed, because a signing certificate costs money and the project is
free. Windows SmartScreen may say "Windows protected your PC". Choose **More info**, then
**Run anyway**. The source code is public, and the release notes include a SHA-256 hash for
each file. Verify a download in PowerShell:

```powershell
Get-FileHash .\Weendows-Setup-1.0.0.exe -Algorithm SHA256
```

Some antivirus products may be cautious about an unsigned application that loads a native
module (`koffi`). If that happens, report it to the vendor as a false positive and check the
hash above rather than disabling protections.

### Portable build

The portable exe runs without installing. It stores its data in the normal per-user folder
`%APPDATA%\Weendows`, so layout and widgets carry over between the portable and installed
builds. The portable build does not check for or install updates.

## Updates

Installed builds check GitHub Releases once a day when **Settings > General > Check for updates**
is on. The switch is on by default. A check contacts GitHub and sends nothing else. When an
update exists, Weendows shows one notification and a banner in **Settings > About**; the
download and restart happen only after you press the buttons. The portable build and development
builds never check.

## Privacy

Weendows has no accounts, telemetry, analytics or backend server. It makes network requests
only for:

- the AI provider you choose, when you use AI features;
- Open-Meteo, when a weather widget is used;
- hosts you explicitly approve for a widget's `hl.net.fetch` calls;
- GitHub Releases, when the update check is enabled.

See [PRIVACY.md](PRIVACY.md) for the exact list.

## Build from source

Requirements: Windows 10 22H2 or Windows 11, Node.js 22 or newer, npm and Git.

```powershell
npm install
npm run dev
```

Checks and builds:

```powershell
npm run typecheck
npm run lint
npm test
npm run build
npm run dist:dir   # unpacked build in release/win-unpacked
npm run dist       # NSIS installer and portable exe in release/
```

`npm run dist` collects third-party licenses, type-checks and then runs electron-builder. The
installer and portable exe use x64 Windows targets and per-user installation.

## Release process

1. Update `CHANGELOG.md` and set the version with `npm version <version> --no-git-tag-version`.
2. Check that the version and tag match: `npm run release:check -- v<version>`.
3. Commit, tag and push: `git tag v<version>`, `git push --follow-tags`.
4. The Release workflow builds the setup exe, portable exe and `latest.yml`, then creates a
   **draft** GitHub release. Review the draft, add the SHA-256 hashes to the notes, and publish
   it yourself.

Draft releases are invisible to the updater, so a release never reaches users by accident.

## Project documents

- [PRIVACY.md](PRIVACY.md): every network call and what it sends.
- [SECURITY.md](SECURITY.md): how to report a vulnerability privately.
- [CHANGELOG.md](CHANGELOG.md): release history.
- [docs/decisions.md](docs/decisions.md): engineering decisions and measured results.

## License

MIT. See [LICENSE](LICENSE). Third-party licenses are shown in **Settings > About** and shipped
in `THIRD_PARTY_LICENSES.txt`.
