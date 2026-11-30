# Privacy

Weendows is local-first. There are no Weendows accounts, telemetry, analytics, crash
reporting or backend servers. The app does not send usage data anywhere.

## What is stored on this PC

Everything Weendows creates stays under `%APPDATA%\Weendows`:

- `settings.json`, `layout.json`, `grids.json`, `groups.json`, `wallpapers.json`,
  `taskbar.json`, `ai-settings.json`, `startup.json` and `cursor` preferences;
- `secrets.json`: the AI key encrypted with Electron `safeStorage`;
- `widgets\`: widget manifests, HTML, storage and history;
- `wallpapers\` and `cache\`: imported wallpapers, thumbnails and app icons;
- `logs\`: rotating diagnostic logs.

Logs never contain API keys, AI prompts or widget source code. Diagnostics export copies the
last three log files and a version summary only; it does not include `secrets.json`.

## Network calls

| Destination                                                                                                                    | When                                                                              | What is sent                                                                             | Notes                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| The AI provider you choose (Google Gemini at `generativelanguage.googleapis.com`, or the OpenAI-compatible base URL you enter) | Only when you generate, revise or repair a widget                                 | Your prompt, the current widget source for revisions, and your API key                   | The key comes from `secrets.json` and is sent only to that provider. Localhost URLs are allowed for local models such as Ollama.       |
| `geocoding-api.open-meteo.com` and `api.open-meteo.com`                                                                        | Only when a weather widget asks for a city or refreshes its forecast              | The city name, coordinates and a standard HTTP user agent                                | Open-Meteo needs no account. See its terms and privacy policy.                                                                         |
| Hosts you approve in a widget permission prompt                                                                                | Only when a widget calls `hl.net.fetch`                                           | The widget's request method, URL, approved headers and body                              | HTTPS only, GET/POST only, no cookies, private and loopback addresses blocked, 2 MB response cap. Widgets cannot reach any other host. |
| GitHub (`github.com` / `api.github.com` release endpoints)                                                                     | Only in an installed build when **Check for updates** is on, at most once a day   | The app version, platform and architecture through the standard electron-updater request | The portable build and development builds never check. Turn the switch off to stop all update requests.                                |
| The website you click                                                                                                          | Only when you press a link, for example the issue tracker or a release-notes link | A normal browser request, made by your default browser                                   | Weendows itself does not fetch the page.                                                                                              |

No request carries a Weendows account, advertising identifier or device fingerprint. Widget
network traffic is proxied in the main process so the renderer cannot bypass the allowlist.

## AI keys

The AI key is encrypted with Electron `safeStorage`, which uses Windows DPAPI for the current
Windows user. It is decrypted only in the main process when a request is made. The settings
interface only receives `hasKey`, never the key itself. Remove the key at any time in
**Settings > AI**.

## Children and sensitive data

Weendows does not knowingly collect personal information. Do not paste secrets into widget
prompts, notes widgets or HTML wallpapers; those stay local, but AI prompts are sent to the
provider you selected.

## Changes

Material changes to this policy will be noted in `CHANGELOG.md`. The current policy applies to
Weendows 1.0.0 and later.
