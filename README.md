# figma-bridge-kit

Lets Claude read Figma designs (screenshot, layout, spacing, text styles, colour variables, components, icons, prototype links) **without using any Figma API quota**. A small Figma Desktop plugin sends the frame you select to a loopback-only server on your computer. Claude reads it from there.

It also installs the read-only figma-mcp-free REST tools (optional, they need your own Figma token) and the `/figmamcpfree` skill, which teaches Claude when to use which.

**Fastest way:** open `SETUP-PROMPT.md`, copy the prompt into Claude Code, and follow along. Claude runs everything below except the Figma clicks.

---

## What's in the kit

| File | What it is |
|---|---|
| `figma-kit.mjs` | Installer and helper: `install`, `verify`, `doctor`, `copy-token`, `serve`, `rest-token`, `uninstall` |
| `way-figma-mcp-free.patch` | Way's changes on top of open-source [figma-mcp-free](https://github.com/superdoccimo/figma-mcp-free), pinned commit `c4da3b5` |
| `skill/figmamcpfree/SKILL.md` | The Claude skill (paths filled in at install) |
| `SETUP-PROMPT.md` | The paste-in prompt |

## Requirements

- Windows 10/11 (macOS works too, but is less tested)
- **Node.js 18+**: `winget install -e --id OpenJS.NodeJS.LTS`
- **Git**: `winget install -e --id Git.Git`
- Figma Desktop app (the bridge plugin doesn't run in the browser)
- Claude desktop app or the Claude Code CLI

## Manual install (what the prompt does for you)

```bash
node figma-kit.mjs install
```

Options: `--dir <path>` (default `%USERPROFILE%\tools\figma-mcp-free`), `--port <n>` (default 3845), `--plugin-id <id>`, `--skip-claude`, `--skip-skill`.

The installer:
1. Checks Node and Git.
2. Clones figma-mcp-free at the pinned commit and applies the Way patch. Anything already at that path is moved aside, never deleted.
3. Installs dependencies and builds them (pnpm through npx).
4. Writes the Figma plugin `manifest.json`, which allows `http://localhost:3845` only.
5. Creates a random 256-bit **bridge pairing token** in the per-user figma-mcp-free config (`%APPDATA%\figma-mcp-free\config.json`). The token is never printed. This file is the only token source: if an older setup set the `FIGMA_PLUGIN_BRIDGE_TOKEN` env var, its value is copied in once, so existing plugins keep working.
6. Copies `figma-kit.mjs` next to the install (`%USERPROFILE%\tools\figma-kit.mjs`) for later commands.
7. Adds the `figma-mcp-free` MCP server to `~/.claude.json` at user scope. A timestamped backup is kept.
8. Installs the skill to `~/.claude/skills/figmamcpfree`. An old copy is backed up.
9. Verifies: starts the server, checks the bridge tools exist, and checks the bridge answers.

Then, by hand:
1. **Figma Desktop → Plugins → Development → Import plugin from manifest…** → choose the printed `manifest.json`.
2. **Fully quit and reopen the Claude app.**
3. In Figma, run **figma-mcp-free Local Bridge**. Run `node "%USERPROFILE%\tools\figma-kit.mjs" copy-token`, paste the token into the plugin, tick **Remember**, and press **Test connection**.
4. Select a frame, press **Capture & Send**, and ask Claude: *"read my Figma capture"*.

## Daily use

1. Open the plugin in Figma (it remembers the token if you ticked Remember).
2. Select the frame and press **Capture & Send**.
3. Ask Claude about it ("implement this screen", "what font is the title", "export the icons").

Captures are held in memory only and disappear when Claude restarts. Just capture again.

There's no bridge window to keep open. **The MCP server starts the bridge itself** whenever Claude runs. With several Claude sessions open, the first one hosts it and the others take over within about 15 seconds if it closes.

### Tools Claude gets (bridge, no quota)

| Like the official Figma MCP tool | Bridge tool |
|---|---|
| `get_design_context` | `get_design_context_current_selection` |
| `get_screenshot` | `get_screenshot_current_selection` |
| `get_metadata` | `get_metadata_current_selection` |
| `get_variable_defs` | `get_variable_defs_current_selection` |
| `download_assets` | `download_assets_current_selection` |
| `get_motion_context` | `get_motion_context_current_selection` |
| `get_figjam` | `get_figjam_current_selection` |

The official write and AI tools (`use_figma`, `generate_image`, Code Connect, …) have no free equivalent and aren't included.

### Optional: REST tools

These cover `search_design_system`, `get_component`, and reading a design by figma.com link. They spend your Figma REST allowance, which is small on View seats. To turn them on, run this **yourself** in a terminal and paste a Figma Personal Access Token when asked (Figma → Settings → Security → Personal access tokens, read-only scopes):

```bash
node "%USERPROFILE%\tools\figma-kit.mjs" rest-token
```

Never paste a token into Claude's chat.

## Troubleshooting

**First, always run the doctor.** It checks:
- which process holds the bridge port,
- whether the token matches (by fingerprint, never the token itself),
- IPv4/IPv6 reachability,
- Figma's private-network check,
- the Claude registration.

Then it tells you the fix.

```bash
node "%USERPROFILE%\tools\figma-kit.mjs" doctor
```

Add `--fix` to stop a stale bridge process automatically.

### "Failed to fetch" in the plugin
Nothing answered at `http://localhost:3845`. Usually one of these:
1. **The Claude app isn't open, or wasn't restarted after installing.** The bridge lives inside Claude's figma-mcp-free server. Fully quit Claude (also from the system tray) and reopen it.
2. **An old build is running.** Older builds only listened on IPv4, and newer Figma Desktop tries IPv6 `::1` first. They also didn't allow Figma's private-network check. Restarting Claude loads the current build. The doctor shows `::1 -> refused` or `preflight NOT allowed` in this case.
3. **You use the Claude CLI and it isn't running.** Run `node "%USERPROFILE%\tools\figma-kit.mjs" serve` in a terminal and keep it open while you capture.

### "Unauthorized" in the plugin
The bridge answered, but your token doesn't match the one it's running with. Usually one of these:
1. **The plugin remembered a token from an earlier install.** Run `copy-token`, untick **Remember**, paste the new token, tick **Remember** again, and press **Test connection**.
2. **An old bridge window from a previous manual setup still holds port 3845.** It uses its own random token. Close it, or run `doctor --fix`, then restart Claude.
3. **Claude was started before the latest install.** Restart it.

| Other symptoms | Fix |
|---|---|
| Figma: *"manifest.containsWidget"* or another import error | You're importing an old manifest. Re-run `install` and import the new `manifest.json`. Check it lists only `http://localhost:3845`. If Figma still rejects the plugin id: Plugins → Development → **New plugin…**, copy the id it generates, then run `node figma-kit.mjs install --plugin-id <that id>`. |
| Plugin stuck on "Reading selection…" | Close the plugin and run it again with a file open. |
| Claude has no `figma-mcp-free` tools | Restart the Claude app. Check that `~/.claude.json` has `mcpServers.figma-mcp-free`. |
| Install fails at "Installing dependencies" | The network or proxy is blocking npm/GitHub. Run it again. On a corporate proxy, set `HTTPS_PROXY` first. |
| Port 3845 used by something else | `node figma-kit.mjs install --port 3850`. Then type `http://localhost:3850` in the plugin's URL box. |

## Security notes

- **Read-only.** The plugin has no Figma write calls. A check script in the repo, `node tools/check-plugin.mjs`, enforces that.
- **Loopback only.** The bridge binds to `127.0.0.1`, checks the Host header, requires the pairing token on every request, refuses redirects, limits payload size, and keeps one capture in memory. Nothing is written to disk.
- **Tokens:**
  - The bridge token and the optional REST token live in `%APPDATA%\figma-mcp-free\config.json`, inside your user profile. They're never printed, logged, put in `~/.claude.json`, or committed.
  - **Remember** stores the bridge token in Figma's per-plugin local storage on this computer. Leave it unticked if you'd rather paste it each time.
  - If you think the bridge token leaked, delete the `bridgeToken` line from that config file. A new one is created on next start. Then paste it into the plugin again.
- **No startup entries, services or scheduled tasks.** The bridge only runs while Claude runs.
- **What you're trusting:** the open-source figma-mcp-free at a pinned commit, plus Way's patch, which you can review with `git -C %USERPROFILE%\tools\figma-mcp-free diff`.

## Uninstall / rollback

```bash
node "%USERPROFILE%\tools\figma-kit.mjs" uninstall
```

This removes the Claude registration (with a backup) and the skill. Then remove the plugin in Figma (Plugins → Development → right-click → Remove). You can also delete `%USERPROFILE%\tools\figma-mcp-free`, `%USERPROFILE%\tools\figma-kit.mjs`, and `%APPDATA%\figma-mcp-free`.
