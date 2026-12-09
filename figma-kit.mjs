#!/usr/bin/env node
// figma-bridge-kit: one-shot installer and helper for the Way figma-mcp-free setup
// (local read-only Figma MCP server + Figma Desktop plugin bridge, no Figma quota needed).
//
//   node figma-kit.mjs install    [--dir <path>] [--port 3845] [--plugin-id <id>] [--skip-claude] [--skip-skill]
//   node figma-kit.mjs verify     [--dir <path>] [--port 3845]
//   node figma-kit.mjs copy-token            copy the bridge pairing token to the clipboard (never printed)
//   node figma-kit.mjs rest-token            store YOUR Figma REST token (run it yourself in a terminal)
//   node figma-kit.mjs doctor [--fix]        explain "Failed to fetch" / "Unauthorized" in the plugin (and fix it)
//   node figma-kit.mjs serve                 run the bridge in this window (fallback when Claude isn't running it)
//   node figma-kit.mjs uninstall             remove the Claude registration and the skill (rollback)
// Safe to run again: each step checks what is already there. Nothing secret is printed or logged.

import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const UPSTREAM_URL = "https://github.com/superdoccimo/figma-mcp-free.git";
const UPSTREAM_COMMIT = "c4da3b585acbd3f4b1c769722e7ab3ef15ab6174";
const PNPM = "pnpm@9.15.9";
const DEFAULT_PLUGIN_ID = "1701873549479432318";
const IS_WIN = process.platform === "win32";

const scriptPath = fileURLToPath(import.meta.url);
const scriptDir = dirname(scriptPath);

// ------------------------------------------------------------------ args
const [command = "help", ...rest] = process.argv.slice(2);
const flags = {};
for (let i = 0; i < rest.length; i++) {
  const a = rest[i];
  if (!a.startsWith("--")) continue;
  const key = a.slice(2);
  const next = rest[i + 1];
  if (next !== undefined && !next.startsWith("--")) { flags[key] = next; i++; } else flags[key] = true;
}
const port = Number(flags.port ?? 3845);
if (!Number.isInteger(port) || port < 1 || port > 65535) fail("--port must be 1-65535");
const pluginId = String(flags["plugin-id"] ?? DEFAULT_PLUGIN_ID);
if (!/^\d+$/.test(pluginId)) fail("--plugin-id must be the numeric id Figma generated");

function defaultInstallDir() {
  const sibling = join(scriptDir, "figma-mcp-free");
  if (existsSync(join(sibling, "packages"))) return sibling;
  return join(homedir(), "tools", "figma-mcp-free");
}
const installDir = resolve(String(flags.dir ?? defaultInstallDir()));
const toolsDir = dirname(installDir);
const kitHome = join(toolsDir, "figma-kit.mjs");

// ------------------------------------------------------------------ output
const c = (code, s) => (process.stdout.isTTY ? `\x1b[${code}m${s}\x1b[0m` : s);
let stepNo = 0;
const TOTAL = 9;
const step = (t) => console.log(`\n${c(36, `[${++stepNo}/${TOTAL}] ${t}`)}`);
const ok = (t) => console.log(`  ${c(32, "OK")}   ${t}`);
const info = (t) => console.log(`  ..   ${t}`);
const warn = (t) => console.log(`  ${c(33, "WARN")} ${t}`);
function fail(t, code = 1) { console.log(`  ${c(31, "FAIL")} ${t}`); process.exit(code); }

// Some Windows profiles have a TEMP path with spaces or an 8.3 "~" name that breaks pnpm.
const childEnv = { ...process.env };
if (IS_WIN && /[ ~]/.test(childEnv.TEMP ?? "")) {
  const safe = join(process.env.SystemDrive ?? "C:", "gtmp");
  mkdirSync(safe, { recursive: true });
  childEnv.TEMP = safe; childEnv.TMP = safe;
}

function run(cmd, args, cwd, { allowFail = false, quiet = true } = {}) {
  // npx/pnpm are .cmd shims on Windows and need a shell; git and node do not.
  // stdin is closed so a tool can never sit waiting for input; long steps stream their output live.
  const needsShell = IS_WIN && /^(npx|npm|pnpm)$/.test(cmd);
  const stdio = quiet ? ["ignore", "pipe", "pipe"] : ["ignore", "inherit", "inherit"];
  const r = spawnSync(cmd, args, { cwd, env: childEnv, encoding: "utf8", shell: needsShell, stdio, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  if (r.error && !allowFail) fail(`${cmd} could not start: ${r.error.message}`);
  if (r.status !== 0 && !allowFail) {
    const tail = `${r.stdout ?? ""}\n${r.stderr ?? ""}`.trim().split(/\r?\n/).slice(-25);
    tail.forEach((l) => console.log(`       ${l}`));
    fail(`'${cmd} ${args.join(" ")}' exited with ${r.status}`);
  }
  return { code: r.status, out: (r.stdout ?? "").trim() };
}

async function loadConfigPackage(dir = installDir) {
  const p = join(dir, "packages", "config", "dist", "index.js");
  if (!existsSync(p)) fail(`figma-mcp-free isn't built at ${dir}. Run: node figma-kit.mjs install`);
  return import(pathToFileURL(p).href);
}

const stamp = () => new Date().toISOString().replace(/[-:]/g, "").replace(/\..+/, "").replace("T", "-");

// ------------------------------------------------------------------ commands
switch (command) {
  case "install": await install(); break;
  case "verify": process.exit((await verify()) ? 0 : 1); break;
  case "copy-token": await copyToken(); break;
  case "rest-token": restToken(); break;
  case "uninstall": uninstall(); break;
  case "doctor": process.exit((await doctor()) ? 0 : 1); break;
  case "serve": serve(); break;
  default:
    console.log(readFileSync(scriptPath, "utf8").split(/\r?\n/).slice(1, 13).map((l) => l.replace(/^\/\/ ?/, "")).join("\n"));
}

async function install() {
  const patchFile = join(scriptDir, "way-figma-mcp-free.patch");
  const skillSrc = join(scriptDir, "skill", "figmamcpfree", "SKILL.md");

  step("Checking Node.js and Git");
  const nodeMajor = Number(process.versions.node.split(".")[0]);
  if (nodeMajor < 18) fail(`Node ${process.versions.node} is too old; install Node 18+ (winget install -e --id OpenJS.NodeJS.LTS)`, 2);
  const git = run("git", ["--version"], scriptDir, { allowFail: true });
  if (git.code !== 0) fail("Git is missing. Install it (winget install -e --id Git.Git), open a NEW terminal and run again.", 2);
  if (!existsSync(patchFile)) fail(`way-figma-mcp-free.patch must sit next to figma-kit.mjs (${scriptDir})`);
  if (!existsSync(skillSrc)) fail(`skill/figmamcpfree/SKILL.md must sit next to figma-kit.mjs (${scriptDir})`);
  ok(`Node ${process.versions.node}, ${git.out.replace("git version ", "Git ")}`);

  step(`Getting figma-mcp-free into ${installDir}`);
  mkdirSync(toolsDir, { recursive: true });
  let reuse = false;
  if (existsSync(join(installDir, ".git"))) {
    const origin = run("git", ["-C", installDir, "remote", "get-url", "origin"], toolsDir, { allowFail: true }).out;
    const head = run("git", ["-C", installDir, "rev-parse", "HEAD"], toolsDir, { allowFail: true }).out;
    reuse = origin.includes("superdoccimo/figma-mcp-free") && head === UPSTREAM_COMMIT;
  }
  if (!reuse && existsSync(installDir)) {
    const backup = `${installDir}.backup-${stamp()}`;
    renameSync(installDir, backup);
    warn(`Something else was at ${installDir}; moved it to ${backup}`);
  }
  if (!reuse) {
    // Set line-ending config before the first checkout, or Windows' autocrlf leaves files looking modified.
    run("git", ["-c", "core.autocrlf=false", "clone", "--quiet", "--no-checkout", UPSTREAM_URL, installDir], toolsDir);
    run("git", ["-C", installDir, "config", "core.autocrlf", "false"], toolsDir);
    run("git", ["-C", installDir, "-c", "advice.detachedHead=false", "checkout", "--quiet", UPSTREAM_COMMIT], toolsDir);
  } else info("Existing checkout at the pinned commit found; reusing it.");
  const applied = run("git", ["-C", installDir, "apply", "--reverse", "--check", "--ignore-whitespace", patchFile], toolsDir, { allowFail: true }).code === 0;
  if (applied) ok("Way patch already applied.");
  else {
    const clean = !reuse || run("git", ["-C", installDir, "status", "--porcelain", "--untracked-files=no"], toolsDir).out === "";
    if (!clean) {
      // An older Way patch is in; reset tracked files to the pinned commit, then apply the new one.
      run("git", ["-C", installDir, "stash", "push", "--quiet", "-m", `figma-kit-${stamp()}`], toolsDir);
      warn("Local changes were stashed (git stash list) before applying the new patch.");
    }
    run("git", ["-C", installDir, "apply", "--ignore-whitespace", "--whitespace=nowarn", patchFile], toolsDir);
    ok(reuse ? "Applied the Way patch." : "Cloned at the pinned commit and applied the Way patch.");
  }

  step("Installing dependencies and building (first run takes a few minutes)");
  // "copy" import: pnpm's default hard-linking can hang on managed Windows machines (antivirus/EDR).
  run("npx", ["-y", PNPM, "install", "--frozen-lockfile", "--reporter=append-only", "--package-import-method=copy"], installDir, { quiet: false });
  run("npx", ["-y", PNPM, "run", "build"], installDir, { quiet: false });
  const serverJs = join(installDir, "packages", "mcp-server", "dist", "index.js");
  for (const f of [serverJs, join(installDir, "packages", "cli", "dist", "bridge-cli.js"), join(installDir, "packages", "config", "dist", "index.js")]) {
    if (!existsSync(f)) fail(`Build output missing: ${f}`);
  }
  ok("Built the MCP server and the bridge.");

  step("Writing the Figma plugin manifest");
  run("node", ["plugins/local-bridge/create-manifest.mjs", pluginId, String(port)], installDir);
  const manifest = join(installDir, "plugins", "local-bridge", "manifest.json");
  ok(`${manifest}  (plugin id ${pluginId}, http://localhost:${port} only)`);

  step("Bridge pairing token");
  const cfg = await loadConfigPackage();
  const hadToken = Boolean(process.env.FIGMA_PLUGIN_BRIDGE_TOKEN?.trim() || cfg.readConfig().bridgeToken);
  cfg.getBridgeToken(true);
  ok(hadToken ? "Existing token kept (not shown)." : `Created a random 256-bit token in ${cfg.getConfigPath()} (not shown).`);

  step(`Installing the helper at ${kitHome}`);
  if (resolve(scriptPath) !== resolve(kitHome)) copyFileSync(scriptPath, kitHome);
  ok(`Use: node "${kitHome}" copy-token | rest-token | verify | uninstall`);

  step("Registering the MCP server with Claude Code (user scope)");
  if (flags["skip-claude"]) info("Skipped (--skip-claude).");
  else {
    const claudeJson = join(homedir(), ".claude.json");
    let j = {};
    if (existsSync(claudeJson)) {
      copyFileSync(claudeJson, `${claudeJson}.bak-figma-${stamp()}`);
      j = JSON.parse(readFileSync(claudeJson, "utf8"));
    }
    j.mcpServers ??= {};
    const prev = j.mcpServers["figma-mcp-free"];
    const env = { ...(prev?.env ?? {}) };
    // Only non-secret settings go here. Tokens stay in the protected per-user config.
    if (port !== 3845) env.FIGMA_PLUGIN_BRIDGE_URL = `http://localhost:${port}`; else delete env.FIGMA_PLUGIN_BRIDGE_URL;
    j.mcpServers["figma-mcp-free"] = { type: "stdio", command: "node", args: [serverJs.replace(/\\/g, "/")], env };
    writeFileSync(claudeJson, JSON.stringify(j, null, 2));
    ok(`${prev ? "Updated" : "Added"} figma-mcp-free in ${claudeJson} (backup kept next to it).`);
  }

  step("Installing the /figmamcpfree skill");
  if (flags["skip-skill"]) info("Skipped (--skip-skill).");
  else {
    const dstDir = join(homedir(), ".claude", "skills", "figmamcpfree");
    const dst = join(dstDir, "SKILL.md");
    mkdirSync(dstDir, { recursive: true });
    const text = readFileSync(skillSrc, "utf8")
      .replaceAll("{{TOOLS_DIR}}", toolsDir).replaceAll("{{INSTALL_DIR}}", installDir)
      .replaceAll("{{KIT}}", kitHome).replaceAll("{{PORT}}", String(port));
    if (existsSync(dst) && readFileSync(dst, "utf8") !== text) {
      copyFileSync(dst, `${dst}.bak-${stamp()}`);
      info("Existing skill backed up next to it.");
    }
    writeFileSync(dst, text);
    ok(dst);
  }

  step("Verifying");
  const good = await verify(true);

  const restSet = Boolean(cfg.readConfig().token || process.env.FIGMA_TOKEN);
  console.log(`\n${c(32, "==================== DONE ====================")}`);
  console.log(`Installed to : ${installDir}`);
  console.log(`Plugin file  : ${manifest}`);
  console.log(`Bridge       : http://localhost:${port}  (started automatically by the MCP server whenever Claude runs)`);
  console.log(`REST token   : ${restSet ? "configured" : "not set (optional). Run yourself in a terminal:  node \"" + kitHome + "\" rest-token"}`);
  console.log(`Verify       : ${good ? "OK" : "problems found, see above"}`);
  console.log("\nLeft for you (Claude can't click inside Figma):");
  console.log("  1. Figma Desktop > Plugins > Development > Import plugin from manifest... > choose the Plugin file above.");
  console.log("  2. Fully quit and reopen the Claude app so it loads the new MCP server and skill.");
  console.log(`  3. In Figma run 'figma-mcp-free Local Bridge'. URL: http://localhost:${port}`);
  console.log(`     Token: run  node "${kitHome}" copy-token  then paste, tick Remember, press Test connection.`);
  console.log("  4. Select a frame, press Capture & Send, then ask Claude: 'read my Figma capture'.");
  if (!good) process.exitCode = 1;
}

async function verify(embedded = false) {
  const serverDir = join(installDir, "packages", "mcp-server");
  const sdkBase = join(serverDir, "node_modules", "@modelcontextprotocol", "sdk", "dist", "esm");
  if (!existsSync(sdkBase)) { console.log(`  FAIL MCP SDK not found under ${serverDir}; run install first.`); return false; }
  const { Client } = await import(pathToFileURL(join(sdkBase, "client", "index.js")).href);
  const { StdioClientTransport } = await import(pathToFileURL(join(sdkBase, "client", "stdio.js")).href);
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(serverDir, "dist", "index.js")],
    env: { ...childEnv, FIGMA_PLUGIN_BRIDGE_URL: `http://localhost:${port}` },
    stderr: "pipe"
  });
  const client = new Client({ name: "figma-kit-verify", version: "1" });
  let good = true;
  const say = (okay, t) => console.log(`  ${okay ? c(32, "OK") : c(31, "FAIL")}   ${t}`);
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    const names = new Set(tools.map((t) => t.name));
    const need = ["get_design_context_current_selection", "get_screenshot_current_selection", "get_metadata_current_selection",
      "get_variable_defs_current_selection", "download_assets_current_selection", "get_motion_context_current_selection",
      "get_figjam_current_selection", "get_plugin_bridge_status"];
    const missing = need.filter((n) => !names.has(n));
    say(missing.length === 0, `MCP server answers with ${tools.length} tools${missing.length ? `; missing ${missing.join(", ")}` : ", all bridge tools present"}`);
    if (missing.length) good = false;

    // The server hosts the bridge itself; give it a moment to bind the port.
    let status, lastError = "";
    for (let i = 0; i < 10 && !status; i++) {
      await new Promise((r) => setTimeout(r, 500));
      const res = await client.callTool({ name: "get_plugin_bridge_status", arguments: {} }, undefined, { timeout: 15000 });
      const text = res.content?.find((x) => x.type === "text")?.text ?? "";
      try { const s = JSON.parse(text); if (!res.isError && s.ok) status = s; else lastError = text; } catch { lastError = text; }
    }
    if (status) say(true, `Bridge answers on http://localhost:${port} (capture waiting: ${status.hasSnapshot ? "yes" : "no"})`);
    else {
      good = false;
      const why = /unauthori[sz]ed|401/i.test(lastError)
        ? `Something else on port ${port} uses a different token (an old bridge window?). Close it, then run verify again.`
        : lastError.replace(/\s+/g, " ").slice(0, 200);
      say(false, `Bridge not reachable: ${why}`);
    }
  } catch (e) {
    good = false;
    say(false, `Verify error: ${e instanceof Error ? e.message : e}`);
  } finally {
    await client.close().catch(() => {});
  }
  if (!embedded) console.log(good ? "VERIFY: OK" : "VERIFY: problems found");
  return good;
}

async function copyToken() {
  const cfg = await loadConfigPackage();
  const token = cfg.getBridgeToken(true);
  const [cmd, args] = IS_WIN ? ["clip", []] : process.platform === "darwin" ? ["pbcopy", []] : ["xclip", ["-selection", "clipboard"]];
  const r = spawnSync(cmd, args, { input: token, windowsHide: true });
  if (r.status !== 0) fail(`Couldn't reach the clipboard (${cmd}).`);
  console.log("Bridge token copied to the clipboard (not shown). Paste it into the plugin's Token box, tick Remember, then copy something else to clear the clipboard.");
}

function restToken() {
  const cli = join(installDir, "packages", "cli", "dist", "index.js");
  if (!existsSync(cli)) fail("Run install first.");
  if (!process.stdin.isTTY) fail("Run this yourself in a terminal window: it asks you to paste your Figma Personal Access Token. Never paste the token into chat.");
  console.log("Create a token at Figma > Settings > Security > Personal access tokens (read-only scopes are enough).");
  spawnSync(process.execPath, [cli, "init"], { stdio: "inherit" });
}

function uninstall() {
  const claudeJson = join(homedir(), ".claude.json");
  if (existsSync(claudeJson)) {
    const j = JSON.parse(readFileSync(claudeJson, "utf8"));
    if (j.mcpServers?.["figma-mcp-free"]) {
      copyFileSync(claudeJson, `${claudeJson}.bak-figma-${stamp()}`);
      delete j.mcpServers["figma-mcp-free"];
      writeFileSync(claudeJson, JSON.stringify(j, null, 2));
      console.log(`Removed figma-mcp-free from ${claudeJson} (backup kept).`);
    }
  }
  const skillDir = join(homedir(), ".claude", "skills", "figmamcpfree");
  if (existsSync(skillDir)) { rmSync(skillDir, { recursive: true, force: true }); console.log(`Removed ${skillDir}.`); }
  console.log(`Left in place (delete by hand if you want): ${installDir}, ${kitHome}, and the tokens in the figma-mcp-free config folder (%APPDATA%\\figma-mcp-free on Windows).`);
  console.log("In Figma Desktop: Plugins > Development > right-click 'figma-mcp-free Local Bridge' > Remove. Then restart the Claude app.");
}

// ------------------------------------------------------------------ doctor
// Explains plugin errors without ever showing a token: tokens are compared by an 8-character
// SHA-256 fingerprint only.
function listeners(p) {
  const out = [];
  if (IS_WIN) {
    // Get-NetTCPConnection, not netstat: some managed machines report a listening socket with a blank
    // state that netstat never shows as LISTENING. Keep Listen/Bound/blank, drop connection states.
    const ps = `Get-NetTCPConnection -LocalPort ${Number(p)} -ErrorAction SilentlyContinue | ` +
      `Where-Object { $_.State -in @('Listen','Bound') -or -not "$($_.State)" } | ` +
      `ForEach-Object { "$($_.LocalAddress)|$($_.OwningProcess)" }`;
    const r = spawnSync("powershell", ["-NoProfile", "-Command", ps], { encoding: "utf8", windowsHide: true });
    for (const line of (r.stdout ?? "").split(/\r?\n/)) {
      const [address, pid] = line.trim().split("|");
      if (address && Number(pid) > 0 && !out.some((o) => o.address === address && o.pid === Number(pid))) out.push({ address, pid: Number(pid) });
    }
  } else {
    const r = spawnSync("lsof", ["-nP", `-iTCP:${p}`, "-sTCP:LISTEN", "-Fpn"], { encoding: "utf8" });
    let pid;
    for (const line of (r.stdout ?? "").split("\n")) {
      if (line.startsWith("p")) pid = Number(line.slice(1));
      if (line.startsWith("n")) out.push({ address: line.slice(1).replace(/:\d+$/, ""), pid });
    }
  }
  return out;
}

function commandLine(pid) {
  if (IS_WIN) {
    const r = spawnSync("powershell", ["-NoProfile", "-Command", `(Get-CimInstance Win32_Process -Filter 'ProcessId=${Number(pid)}').CommandLine`], { encoding: "utf8", windowsHide: true });
    return (r.stdout ?? "").trim();
  }
  return (spawnSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8" }).stdout ?? "").trim();
}

function classify(cmd) {
  const s = cmd.replace(/\\/g, "/").toLowerCase();
  if (s.includes("mcp-server/dist/index.js")) return "mcp";
  if (s.includes("bridge-cli") || s.includes(" bridge ") || s.includes("figma-mcp-free-bridge")) return "standalone";
  return "other";
}

function userEnvToken() {
  // The value stays in memory and is only fingerprinted.
  if (!IS_WIN) return undefined;
  const r = spawnSync("reg", ["query", "HKCU\\Environment", "/v", "FIGMA_PLUGIN_BRIDGE_TOKEN"], { encoding: "utf8", windowsHide: true });
  const m = (r.stdout ?? "").match(/FIGMA_PLUGIN_BRIDGE_TOKEN\s+REG_\w+\s+(\S+)/);
  return m ? m[1].trim() : undefined;
}

async function probe(host, token, extraHeaders = {}, method = "GET") {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 3000);
  try {
    const res = await fetch(`http://${host}:${port}/health`, { method, headers: { Authorization: `Bearer ${token}`, ...extraHeaders }, signal: ctrl.signal });
    return { status: res.status, pna: res.headers.get("access-control-allow-private-network") === "true" };
  } catch {
    return { status: "refused" };
  } finally { clearTimeout(t); }
}

async function doctor() {
  const fix = Boolean(flags.fix);
  const cfg = await loadConfigPackage();
  const fp = (t) => (t ? createHash("sha256").update(t).digest("hex").slice(0, 8) : "none");
  const problems = [];
  console.log(c(36, `figma bridge doctor (port ${port})`));

  // 1. Token sources
  const stored = cfg.readConfig().bridgeToken;
  const envUser = userEnvToken();
  const token = cfg.getBridgeToken(true);
  console.log("\nToken fingerprints (never the token itself):");
  console.log(`  config file  : ${fp(token)}${stored ? "" : " (just created)"}   <- what copy-token gives you and what this kit's bridge uses`);
  console.log(`  user env var : ${fp(envUser)}${envUser && envUser !== token ? "   (differs; only very old setups read it)" : ""}`);

  // 2. Name resolution
  const addrs = await lookup("localhost", { all: true }).catch(() => []);
  console.log(`\nlocalhost resolves to: ${addrs.map((a) => a.address).join(", ") || "nothing"}`);

  // 3. Who owns the port
  const byPid = new Map();
  for (const o of listeners(port)) {
    if (!byPid.has(o.pid)) byPid.set(o.pid, { pid: o.pid, addresses: [], cmd: commandLine(o.pid) });
    byPid.get(o.pid).addresses.push(o.address);
  }
  console.log(`\nListening on port ${port}:`);
  if (byPid.size === 0) console.log("  nothing found (if the probes below answer, the owner just couldn't be identified)");
  for (const o of byPid.values()) {
    o.kind = classify(o.cmd);
    const label = o.kind === "mcp" ? "figma-mcp-free MCP server (inside Claude)" : o.kind === "standalone" ? "a standalone bridge (figma-kit serve, or an old bridge window)" : "another program";
    console.log(`  PID ${o.pid} on ${o.addresses.join(" + ")}: ${label}`);
  }

  // 4. Probes, the same way the plugin connects
  const v4 = await probe("127.0.0.1", token);
  const v6 = await probe("[::1]", token);
  const pre = await probe("127.0.0.1", token, { Origin: "null", "Access-Control-Request-Method": "GET", "Access-Control-Request-Private-Network": "true" }, "OPTIONS");
  console.log(`\nWith the config token: 127.0.0.1 -> ${v4.status}, ::1 -> ${v6.status}${pre.status === 204 ? `, private-network preflight ${pre.pna ? "allowed" : "NOT allowed (old build)"}` : ""}`);

  // 5. Claude registration
  let registered = false;
  try {
    const entry = JSON.parse(readFileSync(join(homedir(), ".claude.json"), "utf8")).mcpServers?.["figma-mcp-free"];
    registered = Boolean(entry && existsSync(String(entry.args?.[0] ?? "")));
  } catch { /* missing or unreadable */ }
  console.log(`Claude registration: ${registered ? "OK" : "MISSING or points at a missing file (run install again)"}`);

  // Verdict
  console.log(`\n${c(36, "Diagnosis")}`);
  const stale = [...byPid.values()].filter((o) => o.kind === "standalone" || o.kind === "mcp");
  if (v4.status === "refused" && v6.status === "refused") {
    problems.push("nobody");
    console.log("  'Failed to fetch': no bridge is running.");
    console.log("  - The bridge runs inside the Claude app. Open Claude (fully quit and reopen it once after installing).");
    if (!registered) console.log("  - Claude doesn't know the server yet: run  node figma-kit.mjs install  again, then restart Claude.");
    console.log("  - Fallback right now: run  node figma-kit.mjs serve  in a terminal and keep it open.");
  } else if (v4.status === 401 || v6.status === 401) {
    problems.push("token");
    console.log("  'Unauthorized': the process on the port uses a different token than copy-token gives you.");
    console.log("  It was started by an old setup or before the latest install (an old bridge window, or Claude not restarted).");
    if (fix && stale.length) {
      for (const o of stale) {
        spawnSync(IS_WIN ? "taskkill" : "kill", IS_WIN ? ["/PID", String(o.pid), "/F"] : ["-9", String(o.pid)], { windowsHide: true });
        console.log(`  Stopped PID ${o.pid}.`);
      }
      console.log("  Now fully quit and reopen the Claude app, run copy-token, paste into the plugin and press Test connection.");
    } else if (stale.length) {
      console.log("  Fix: close any old 'bridge serve' window, fully quit and reopen the Claude app (check the system tray),");
      console.log("  then run  node figma-kit.mjs copy-token  and paste again. Or run  node figma-kit.mjs doctor --fix  to stop the stale process.");
    } else if (byPid.size) {
      console.log(`  Another program owns port ${port}: reinstall on a free port, e.g.  node figma-kit.mjs install --port 3850`);
    } else {
      console.log("  Fix: close any old 'bridge serve' window, fully quit and reopen the Claude app (check the system tray),");
      console.log("  then run  node figma-kit.mjs copy-token  and paste again. If it persists, restart the computer.");
    }
  } else if (v4.status === 200 && v6.status !== 200 && addrs[0]?.family === 6) {
    problems.push("ipv6");
    console.log("  'Failed to fetch' likely: Figma tries ::1 first but the running bridge only listens on 127.0.0.1 (old build).");
    console.log("  Fix: fully quit and reopen the Claude app so it runs the updated server.");
  } else if (v4.status === 200 && pre.status === 204 && !pre.pna) {
    problems.push("pna");
    console.log("  'Failed to fetch' likely: newer Figma blocks localhost calls unless the bridge allows private-network access (old build).");
    console.log("  Fix: fully quit and reopen the Claude app so it runs the updated server.");
  } else if (v4.status === 200) {
    console.log("  The bridge is up and accepts the config token.");
    console.log(`  In the plugin: URL http://localhost:${port}, run  node figma-kit.mjs copy-token , paste, press Test connection.`);
    console.log("  If the plugin still says Unauthorized, it is using an old remembered token: untick Remember, paste the new one, tick it again.");
  } else {
    problems.push("other");
    console.log(`  Unexpected answer (127.0.0.1 -> ${v4.status}). Another program may own port ${port}: reinstall with --port 3850.`);
  }
  return problems.length === 0;
}

function serve() {
  const cli = join(installDir, "packages", "cli", "dist", "bridge-cli.js");
  if (!existsSync(cli)) fail("Run install first.");
  console.log("Running the bridge in this window (Ctrl+C to stop). The Claude app's own bridge takes over when this closes.");
  spawnSync(process.execPath, [cli, "serve", "--port", String(port)], { stdio: "inherit", env: childEnv });
}
