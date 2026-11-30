# Changelog

All notable changes to Weendows are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions use
[Semantic Versioning](https://semver.org/).

## [1.0.0] - Unreleased

### Added

- Desktop widget layer with 27 built-in designs, drag, resize, snapping, lock, opacity,
  per-widget appearance, multi-monitor restore and an edit-mode hotkey.
- AI widget generation, revision and repair with Gemini or any OpenAI-compatible provider,
  using the user's own encrypted API key, sandboxed preview and explicit permission approval.
- App grid, Start-menu scanning, iPhone-style app bundles and bundle popovers.
- Static, slideshow and live wallpapers (MP4, WebM and HTML) with fullscreen and battery pause.
- Optional taskbar replacement, cursor packs and a system-wide cursor opt-in.
- Settings studio with themes, onboarding, safe mode, crash recovery, diagnostics export,
  per-widget runtime metrics, i18n infrastructure and accessibility basics.
- Security core: sandboxed widget iframes, strict CSP, permission checks, rate limits, host
  allowlists and a private-address-blocking network proxy.
- Per-user NSIS installer and portable exe, GitHub Releases publishing, a consent-based updater,
  license collection and project documents.

### Security

- Widget network traffic cannot bypass the main-process proxy.
- AI and imported widget HTML is validated and never receives Node.js or preload access.
- The portable build does not self-update; installed updates require explicit user action.
