<p align="center"><img src="assets/logo.svg" alt="100bcards Sync project logo" width="420"></p>

# 100bcards Sync

**Language:** English | [简体中文](README_CN.md)

> The logo above belongs to this project. This is an unofficial tool and is not affiliated with the game creator.

A browser userscript for moving your [100bcards.com](https://100bcards.com/) (1 in 100 Billion) game save between a computer and a phone.

The game has no account based cloud save. Its progress lives in the current browser's `localStorage`, and Firefox Sync does not copy website storage between devices. This script offers two ways to move it:

- **Manual transfer:** export a JSON file on one device and import it on the other. No setup required.
- **Optional cloud sync:** store the save in your own secret GitHub Gist, then upload or load it from either device.

The script only transfers the save. It does not change gameplay or card values. **Back up your save before using it.**

## Quick start

1. Install [Tampermonkey](https://www.tampermonkey.net/) or Violentmonkey in desktop Firefox. On Android Firefox, use version 120 or newer for Tampermonkey, or 121 or newer for Violentmonkey.
2. [Install the userscript](https://raw.githubusercontent.com/si6moonlxy-cyber/100bcards-sync/main/userscript/100bcards-sync.user.js). You can also import [the script file](userscript/100bcards-sync.user.js) from your userscript manager.
3. Open [100bcards.com](https://100bcards.com/). The **存档同步** (Save Sync) button appears at the lower left. Its panel can scroll on a phone.

If the phone already has the save you want, use **导出文件** (Export file) there and **导入文件** (Import file) on the computer. For Gist sync, upload from the phone first, then load the same Gist on the computer. Avoid uploading a new computer save over the phone save during initial setup.

## What it does

- Export the save as a `.json` file or copy its JSON to the clipboard.
- Import a file or pasted JSON. Before overwriting, compare the local and incoming summaries; keep up to three local backups.
- Optionally upload local changes to a secret GitHub Gist after about six seconds of inactivity.
- Detect remote changes and offer **载入并刷新** (Load and refresh), with an optional automatic pull setting.
- Compare the local, remote, and last synced hashes. When both sides changed, ask you to choose a direction.
- Accept both this project's export format and the game's original save JSON.

## Can Firefox Sync move the save?

No. The game stores progress, collection, packs, and settings in the browser's website storage under `human-archive-pixel-2`. Firefox Sync does not sync that site's `localStorage`. Another browser or device starts with its own save until you import or load one.

## Manual transfer

1. On the source device, open the game and choose **存档同步 → 导出文件** (Export file), or **复制 JSON** (Copy JSON).
2. Transfer the file or text to the other device.
3. On the destination device, choose **导入文件** (Import file), or **粘贴导入** (Paste and import).
4. Check the comparison, confirm, and let the page refresh.

Import replaces the entire destination save. The script first stores a backup in that browser's `localStorage`. Keep the game tab open until it refreshes.

## GitHub Gist sync

1. [Create a classic GitHub token](https://github.com/settings/tokens/new?scopes=gist&description=100bcards-sync) with only the `gist` scope.
2. On the device with the save you want to keep, enter the token in the panel, choose **保存 Token** (Save Token), then **上传到云端** (Upload to cloud). The first upload creates a secret Gist and fills in its Gist ID.
3. On the other device, install the same userscript. Enter the same token and Gist ID, then choose **从云端载入** (Load from cloud).
4. Leave automatic upload enabled if you want local changes to be uploaded. Before switching devices, load the cloud save manually or enable **自动拉取并刷新** (Auto pull and refresh).

Start with the more complete save and upload it first. Do not perform the first upload on both devices independently.

### Conflict rules

Sync replaces the whole save; it does not merge collections or other fields.

| Local and remote state | Action |
| --- | --- |
| Both match | Already synced |
| Only the local save changed | Upload, if automatic upload is enabled |
| Only the remote save changed | Offer to load, or auto load if enabled |
| Both changed, or both have different saves during first sync | Show a conflict and let you choose |

The decision uses hashes of the local save, remote save, and last successfully synced save. A manual upload can overwrite the remote save after confirmation; a manual load can overwrite the local save after confirmation and backup. Play on one device at a time for the clearest sync history.

## Save format

The game save is a JSON string at:

```js
localStorage.getItem('human-archive-pixel-2')
```

The script validates the `keys` array. Other fields may change as the game evolves:

| Field | Meaning |
| --- | --- |
| `keys` | Collected cards, such as `["123:45"]` (character ID:age) |
| `level` | Level and experience |
| `packs` | Pack inventory |
| `market` | Market shelves and claims |
| `pity`, `pitySR`, `urPity` | Pity counters |
| `gifted`, `pastLives`, `nameOverrides` | Gifts, past lives, and custom names |
| `draws`, `favorites`, `sound`, `lang` | Statistics and settings |

Exports and Gist files wrap the original save in an envelope:

```json
{
  "format": "100bcards-save-sync",
  "version": 1,
  "savedAt": "2026-12-02T13:00:00.000Z",
  "device": "dev-ab12cd34",
  "gameKey": "human-archive-pixel-2",
  "summary": { "cards": 273, "level": 12, "packs": 104, "draws": 418 },
  "save": { "keys": ["1:2"], "level": { "lv": 12, "charge": 0 } }
}
```

An import may contain this envelope or the game's original save object. For comparison, the script sorts object keys before hashing the JSON with FNV-1a. While applying an import, it briefly blocks writes to the game's storage key and immediately reloads the page, preventing an old in-memory game state from writing back over the imported save.

## Security and privacy

- The token is stored in the current browser's `localStorage` under `100bcards-sync:meta` and sent to `api.github.com` for GitHub API calls.
- Gist content is stored in **your** GitHub account. The script may fetch a Gist file from `gist.githubusercontent.com` without sending the token to that domain.
- A secret Gist is unlisted, **not encrypted**. Anyone with its URL can read it. Do not put private information in custom names.
- Use a token with only the `gist` scope. Revoke it in GitHub if it is exposed.
- The script does not load remote code or send analytics. It does not alter save values; editing the JSON yourself is at your own risk.

## Development

```text
userscript/100bcards-sync.user.js   Single file userscript
test/core.test.mjs                  Save validation, envelope, conflict, backup tests
test/ui.test.mjs                    Panel and sync flow tests with jsdom
.github/workflows/test.yml          CI
```

Use Node.js 20.19 or newer:

```bash
npm ci
npm run check
npm test
```

Core tests have no dependency. The UI tests skip when `jsdom` is unavailable; `npm ci` installs it so the full suite runs. For a new script release, update `@version` in the userscript, `version` in `package.json`, and [CHANGELOG.md](CHANGELOG.md) together. The userscript's `@downloadURL` and `@updateURL` point to the `main` branch.

## Troubleshooting

- **No save found:** Make progress in a new game first, such as drawing a card, so it writes a save to `localStorage`.
- **Android export does nothing:** Version 1.0.1 uses Tampermonkey's `GM_download` first. If no file appears, use **复制 JSON** (Copy JSON), paste it into a `.json` file, and check Firefox's downloads.
- **Nothing changed after import:** Check the panel log, verify the imported JSON has a `keys` array, and check for a browser storage error. Backups have the prefix `100bcards-sync:backup:`.
- **The game changed its save key:** The script also scans keys beginning with `human-archive`. If the panel no longer loads, please open an issue.
- **Cloud save lost:** Check the Gist's Revisions history and the last three local pre-import backups.
- **Can two device collections be merged?** Not currently. A safe merge would also need to reconcile pity counters, inventory, and market state.

## Related projects

- [mesakas/100bcards-panel](https://github.com/mesakas/100bcards-panel) — pack panel and auto opening
- [boitar/100bcards-helper](https://github.com/boitar/100bcards-helper) — pack claims, draw statistics, and save export/import
- [eric-thy/100bcards](https://github.com/eric-thy/100bcards) — reference for the game's frontend save structure

## License

[MIT](LICENSE) · [Changelog](CHANGELOG.md)
