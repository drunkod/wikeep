# DeepWiki WebMCP Toolkit v0.2.1

This is a backup of the existing Violentmonkey userscript, installed and tested on 2026-11-30. It retains the original eight DeepWiki research tools and adds 17 Wikeep-backed tools (25 total). It is separate from the Wikeep Chrome extension and does not change its existing data.

## Restore
1. Open the Violentmonkey dashboard and select **DeepWiki WebMCP Toolkit** (namespace: remote-mcp-jazz).
2. Back up the current script and its data first. Replace the code with the contents of [deepwiki-webmcp-v0.2.1.user.js](deepwiki-webmcp-v0.2.1.user.js), save, and reload a DeepWiki repository page. Do not install a duplicate of the same script. The script uses GM storage and anonymous access to the public DeepWiki API.
3. Discover WebMCP tools on the page. Verify 25 tool registrations, then run `deepwiki_export_markdown` with `{"raw":true}` for a full repository report. The Markdown is downloaded and retained in the userscript library.
4. The original verified v0.1.2 is in [backups](backups/) for rollback. Script backups do not include saved GM data. Export that data separately with `deepwiki_export_backup` before migrating or reinstalling.

## Rebuild
Use Node.js and Bun 1.4.0. From this directory:

```sh
(cd vendor/wikeep && npm ci --ignore-scripts --no-audit --no-fund)
node build.mjs
shasum -a 256 -c SHA256SUMS
```

The vendored sources are a narrowly scoped snapshot of the actual Wikeep parser/exporter implementation used in the installed bundle. The local Wikeep working tree had changes based on commit c4d39f1981a144871ed30c8670fec397be1a8229; this backup does not represent that tree as a clean commit. Dependency versions and integrity hashes are pinned in the vendor lockfile. License notices are retained under vendor/wikeep/LICENSE and licenses/. The built script contains no saved report data, browser settings, or credentials.

## Acceptance
- Installed version 0.2.1: 25 tools (8 original + 17 new) after page reload in Helium Profile 4.
- One-call full Markdown export of telepath-computer/television: 34/34 sections, 196277 characters, 196363 bytes, 76 Mermaid blocks; exported file matched the Wikeep reference SHA-256.
- Full save survived reload; replay did not duplicate; single-section capture and full capture from a section worked.
- Saved full-wiki refresh fixed in 0.2.1; search, backup export, synthetic session import, duplicate skip, session Markdown export and exact test-record deletion verified.
- Real remote search-session API capture, prolonged automatic capture/refresh, cross-device backup restoration, clear-all, and authenticated Devin-domain migration remain unverified. Auto-capture and auto-refresh are disabled by default. Existing Wikeep extension data was not modified. Automatic updates for this particular userscript were disabled when the local changes were installed.
