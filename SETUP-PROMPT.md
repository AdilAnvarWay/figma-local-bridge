# Paste this into Claude Code

Unzip `figma-bridge-kit.zip` (anywhere, e.g. your Downloads folder), open the Claude desktop app (Code tab) or the `claude` CLI, and paste everything between the lines below.

---

Set up the Way "figma-mcp-free" Figma bridge on this computer, end to end, using the figma-bridge-kit I unzipped. Do as much as possible yourself; only stop for things that need me (clicks inside Figma Desktop, or approving a software install).

1. Find the kit: search my Downloads, Desktop and Documents folders (and their subfolders, 3 levels deep) for a folder containing `figma-kit.mjs`, `way-figma-mcp-free.patch` and `skill/figmamcpfree/SKILL.md`. If there's more than one, use the newest. Read `figma-kit.mjs` and `README.md` before running anything.
2. Check that Node.js 18+ and Git are installed. If either is missing, tell me the exact `winget install` command from the README and ask before running it. After an install, use a fresh shell.
3. Run `node "<kit folder>/figma-kit.mjs" install` with no extra flags. It takes a few minutes, so run it in the background if your tools allow it. Show me the step-by-step result. If a step fails, read the error, fix the cause (for example a missing tool or a blocked network), and run the installer again. It's safe to re-run.
4. When it says DONE, walk me through the manual steps, one at a time, waiting for me to say "done" after each:
   a. Figma Desktop → Plugins → Development → Import plugin from manifest… → choose the `manifest.json` path the installer printed.
   b. In Figma, open any design file, then run Plugins → Development → **figma-mcp-free Local Bridge**.
   c. You run `node "<tools folder>/figma-kit.mjs" copy-token`, which copies the pairing token to my clipboard. Then I paste it into the plugin's token box, tick **Remember**, and press **Test connection**. It should say Connected.
      If the plugin says **Failed to fetch** or **Unauthorized**, run `node "<tools folder>/figma-kit.mjs" doctor`. Follow its diagnosis (restart the Claude app, re-copy the token, or run `doctor --fix` to stop a stale bridge), then try again. If Claude itself has to restart, tell me to say "continue the Figma bridge setup" in the new session.
   d. I select one frame and press **Capture & Send**.
5. Then check it works: if the `mcp__figma-mcp-free__*` tools aren't loaded in this session, tell me to fully quit and reopen the Claude app and to say "check the capture" in a new session. If they're loaded, call `get_plugin_bridge_status`, then `get_design_context_current_selection` with depth 2. Then give me the frame name, size, and one text style, so I know it worked.
6. Finish with a short summary of what was installed and where, and how to undo it (`node "<tools folder>/figma-kit.mjs" uninstall`).

Rules while doing this:
- Never print, read aloud, log, or write to a file the bridge token or any Figma token. Never open the figma-mcp-free `config.json`. Use `copy-token` for the clipboard only.
- If I want the optional REST features (search_design_system, reading by figma.com link), tell me to run `node "<tools folder>/figma-kit.mjs" rest-token` myself in a terminal. Never ask me to paste a token into chat.
- Don't change anything else on my machine beyond what the installer does. Don't commit or push anything.

---
