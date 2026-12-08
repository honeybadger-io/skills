import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { getAgentTypes } from "add-mcp";
import { parse as parseJsonc } from "jsonc-parser";
import {
  AGENTS, COPILOT_EU_SERVER, MCP_URLS, PLUGIN, REPO, SKILLS_CLI, findAgent, nodeAtLeast, piSource, plan, prompt, repoSource, usesSharedFolder,
} from "../src/agents.js";
import { AGENT_SIGNS } from "../src/agent-run.js";
import { banner, colorSupport } from "../src/banner.js";
import { exec, execute, runStep, stopRunning } from "../src/execute.js";
import { uncommittedChanges } from "../src/main.js";
import { progress } from "../src/progress.js";
import {
  addMcpServer, ampHasServer, ampWriteMeta, codexConfigHasComments, commandEnv, homePath, shellQuote, findRepo, copilotDisablesHoneybadger, findBin, projectPaths, repoRoot, honeybadgerSkillsIn, isCI, looksLikeApp,
  parseClaudePlugins, parseCodexPlugins, parseCopilotPlugins, parseMarketplaces, parsePiPackages,
} from "../src/install.js";

const tmp = () => mkdtempSync(join(tmpdir(), "hb-wizard-"));

// add-mcp reads the home directory when it loads, so this runs in a child
// process with HOME pointed at a temp dir, away from your real configs.
test("addMcpServer keeps other servers and replaces ours", () => {
  const home = tmp();
  const file = join(home, ".cursor", "mcp.json");
  mkdirSync(join(home, ".cursor"));
  writeFileSync(file, JSON.stringify({ mcpServers: { other: { url: "https://example.com/mcp" } } }));
  const install = new URL("../src/install.js", import.meta.url).href;
  const script = `
    const { addMcpServer } = await import(${JSON.stringify(install)});
    addMcpServer(["cursor"], "honeybadger", "https://old.example.com/mcp");
    addMcpServer(["cursor"], "honeybadger", ${JSON.stringify(MCP_URLS.us)});
  `;
  execFileSync(process.execPath, ["--input-type=module", "-e", script], {
    env: { ...process.env, HOME: home, USERPROFILE: home },
  });
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).mcpServers, {
    other: { url: "https://example.com/mcp" },
    honeybadger: { url: MCP_URLS.us },
  });
});

test("addMcpServer writes project files when local, and returns their paths", () => {
  const home = tmp();
  const dir = tmp();
  const install = new URL("../src/install.js", import.meta.url).href;
  const script = `
    const { addMcpServer } = await import(${JSON.stringify(install)});
    const options = { local: true, cwd: ${JSON.stringify(dir)} };
    addMcpServer(["cursor", "codex", "pi"], "honeybadger", ${JSON.stringify(MCP_URLS.eu)}, options);
    addMcpServer(["cursor", "codex", "pi"], "honeybadger", ${JSON.stringify(MCP_URLS.eu)}, options);
    const paths = addMcpServer(["cursor", "codex", "pi"], "honeybadger", ${JSON.stringify(MCP_URLS.us)}, options);
    console.log(JSON.stringify(paths));
  `;
  const out = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
    env: { ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: join(home, ".codex") },
    encoding: "utf8",
  });
  assert.deepEqual(JSON.parse(out), [join(dir, ".cursor/mcp.json"), join(dir, ".codex/config.toml"), join(dir, ".pi/mcp.json")]);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, ".cursor/mcp.json"), "utf8")).mcpServers, { honeybadger: { url: MCP_URLS.us } });
  for (const name of [".cursor", ".codex", ".pi"]) assert.ok(!existsSync(join(home, name)), name);
});

test("findBin returns the first bin on PATH", { skip: process.platform === "win32" }, () => {
  const dir = tmp();
  writeFileSync(join(dir, "cursor-agent"), "");
  chmodSync(join(dir, "cursor-agent"), 0o755);
  assert.equal(findBin(["agent", "cursor-agent"], dir), "cursor-agent");
  assert.equal(findBin(["claude"], dir), undefined);
});

test("ampWriteMeta finds Amp's sidecar next to the settings a run wrote", () => {
  const root = tmp();
  mkdirSync(join(root, ".amp"));
  writeFileSync(join(root, ".amp", "settings.json"), "{}");
  const written = [join(root, ".amp", "settings.json"), ".mcp.json"];
  assert.deepEqual(ampWriteMeta(root, written), []);
  writeFileSync(join(root, ".amp", "settings.json.amp-write-meta"), '{"version":1}');
  assert.deepEqual(ampWriteMeta(root, written), [join(".amp", "settings.json.amp-write-meta")]);
  // Only when the run wrote Amp's settings
  assert.deepEqual(ampWriteMeta(root, [".mcp.json"]), []);
});

test("looksLikeApp finds app files by name or extension, in any of the directories", () => {
  const dir = tmp();
  assert.equal(looksLikeApp(dir), false);
  // A git repo alone isn't an app
  mkdirSync(join(dir, ".git"));
  assert.equal(looksLikeApp(dir), false);
  for (const file of ["Gemfile", "shard.yml", "deps.edn", "project.clj", "Package.swift", "build.gradle.kts", "uv.lock"]) {
    const app = tmp();
    writeFileSync(join(app, file), "");
    assert.equal(looksLikeApp(app), true, file);
  }
  for (const name of ["Api.csproj", "App.fsproj", "App.sln", "my.gemspec"]) {
    const app = tmp();
    writeFileSync(join(app, name), "");
    assert.equal(looksLikeApp(app), true, name);
  }
  // Xcode projects are directories
  const xcode = tmp();
  mkdirSync(join(xcode, "App.xcodeproj"));
  assert.equal(looksLikeApp(xcode), true);
  // A subdirectory of an app counts through the repo root
  const root = tmp();
  writeFileSync(join(root, "go.mod"), "");
  mkdirSync(join(root, "cmd"));
  assert.equal(looksLikeApp(join(root, "cmd")), false);
  assert.equal(looksLikeApp(join(root, "cmd"), root), true);
  assert.equal(looksLikeApp(join(dir, "missing")), false);
});

const everyone = () => AGENTS.map((agent) => ({ ...agent, bin: agent.bins[0] }));

test("Claude Code gets the plugin and nothing else", () => {
  const steps = plan([{ ...findAgent("claude"), bin: "claude" }], "us", { env: {} });
  assert.deepEqual(
    steps.map((s) => s.cmd?.join(" ")),
    [
      "claude plugin marketplace add honeybadger-io/skills",
      `claude plugin install ${PLUGIN} --config mcp_url=${MCP_URLS.us}`,
    ],
  );
});

test("Claude Code keeps an existing honeybadger marketplace instead of adding ours", () => {
  const claude = [{ ...findAgent("claude"), bin: "claude" }];
  const adds = (marketplaces) =>
    plan(claude, "us", { state: { marketplaces: { claude: marketplaces } }, env: {} }).filter((s) => s.cmd?.includes("marketplace"));
  assert.equal(adds([]).length, 1);
  assert.equal(adds(["honeybadger"]).length, 0);
});

test("EU points every agent at the EU server and never the US one", () => {
  const steps = plan(everyone(), "eu", { env: {} });
  const text = JSON.stringify(steps);
  assert.ok(!text.includes(MCP_URLS.us));
  assert.ok(steps.some((s) => s.cmd?.join(" ") === `claude plugin install ${PLUGIN} --config mcp_url=${MCP_URLS.eu}`));
  assert.equal(steps.find((s) => s.mcp).url, MCP_URLS.eu);
  assert.ok(steps.some((s) => s.cmd?.join(" ") === `amp mcp add honeybadger ${MCP_URLS.eu}`));
});

test("the launch prompt names the region and its MCP server", () => {
  const us = prompt("us");
  assert.match(us, /honeybadger-get-started/);
  assert.match(us, /\bUS region\b/);
  assert.match(us, /\bmcp\.honeybadger\.io\b/);
  assert.doesNotMatch(us, /EU|eu-mcp/);

  const eu = prompt("eu");
  assert.match(eu, /honeybadger-get-started/);
  assert.match(eu, /\bEU region\b/);
  assert.match(eu, /\beu-mcp\.honeybadger\.io\b/);
  assert.doesNotMatch(eu, /US|(?<!eu-)mcp\.honeybadger\.io/);
});

test("Antigravity CLI says how to log in to the MCP server, since it doesn't ask", () => {
  const agent = AGENTS.find((a) => a.id === "antigravity");
  assert.match(agent.login, /\/mcp/);
  assert.match(agent.login, /Authenticate/);
});

test("agents that start with a prompt take it as the last argument", () => {
  for (const agent of AGENTS.filter((a) => a.launch)) {
    assert.equal(agent.launch("set it up", "/app").at(-1), "set it up", agent.id);
  }
});

test("the plugin's mcp_url option allows exactly the wizard's two URLs, US by default", () => {
  const manifest = JSON.parse(readFileSync(new URL("../../.claude-plugin/plugin.json", import.meta.url), "utf8"));
  const option = manifest.userConfig.mcp_url;
  assert.equal(option.default, MCP_URLS.us);
  assert.deepEqual(option.options, [MCP_URLS.us, MCP_URLS.eu]);
  assert.equal(manifest.mcpServers.honeybadger.url, "${user_config.mcp_url}");
});

test("the marketplace and skills come from the GitHub repo, or a checkout in tests", () => {
  assert.equal(repoSource({}), REPO);
  assert.equal(repoSource({ HONEYBADGER_WIZARD_MARKETPLACE: "/src/skills" }), "/src/skills");
});

const skillsInstall = (steps) => steps.filter((s) => s.cmd?.includes(SKILLS_CLI));

test("other agents get the skills in one skills CLI run, and one MCP step", () => {
  const steps = plan(everyone(), "us", { env: {} });
  const installs = skillsInstall(steps);
  assert.equal(installs.length, 1);
  assert.deepEqual(installs[0].cmd, [
    "npx", "-y", SKILLS_CLI, "add", REPO, "--global",
    "--agent", "codex", "cursor", "opencode", "gemini-cli", "antigravity-cli", "github-copilot", "amp", "pi", "universal",
    "--skill", "*", "--yes",
  ]);
  assert.equal(installs[0].env.DISABLE_TELEMETRY, "1");
  const mcp = steps.filter((s) => s.mcp);
  assert.equal(mcp.length, 1);
  assert.deepEqual(mcp[0].mcp, AGENTS.filter((a) => a.mcp).map((a) => a.mcp));
  assert.ok(steps.some((s) => s.cmd?.join(" ") === `amp mcp add honeybadger ${MCP_URLS.us}`));
});

test("add-mcp knows every agent id we pass it", () => {
  const known = getAgentTypes();
  for (const agent of AGENTS.filter((a) => a.mcp)) {
    assert.ok(known.includes(agent.mcp), `add-mcp doesn't know ${agent.mcp}`);
  }
});

test("agents picked without their CLI run nothing but the skills CLI", () => {
  const agents = AGENTS.map((agent) => ({ ...agent, bin: undefined }));
  const steps = plan(agents, "us", { env: {} });
  assert.deepEqual(steps.filter((s) => s.cmd), skillsInstall(steps));
  assert.deepEqual(steps.filter((s) => s.manual).map((s) => s.manual), [
    [
      ["claude", "plugin", "marketplace", "add", REPO],
      ["claude", "plugin", "install", PLUGIN, "--config", `mcp_url=${MCP_URLS.us}`],
    ],
    [["pi", "mcp", "login", "honeybadger"]],
    [["amp", "mcp", "add", "honeybadger", MCP_URLS.us]],
  ]);
});

test("banner fits the terminal: bolt and wordmark, wordmark alone, or nothing", () => {
  const details = [["release", "honeybadger wizard v0.0.0"], ["agents", "x".repeat(200)]];
  const widest = (text) => Math.max(...text.split("\n").map((line) => line.length));
  const wide = banner({ columns: 120, details });
  assert.ok(wide.includes("$$$") && widest(wide) <= 120);
  const narrow = banner({ columns: 80, details });
  assert.ok(!narrow.includes("$$$") && narrow.includes("/____/") && widest(narrow) <= 80);
  assert.equal(banner({ columns: 40, details }), "");
});

test("banner color follows Node's color support check", () => {
  assert.equal(colorSupport({ NO_COLOR: "1", COLORTERM: "truecolor" }), null);
  assert.equal(colorSupport({ FORCE_COLOR: "0", COLORTERM: "truecolor" }), null);
  assert.equal(colorSupport({ TERM: "dumb" }), null);
  assert.equal(colorSupport({ COLORTERM: "truecolor" }), "truecolor");
  assert.equal(colorSupport({ TERM: "xterm-256color" }), "ansi256");
  assert.ok(!banner({ columns: 120, details: [["a", "b"]] }).includes("\x1b["));
  assert.ok(banner({ columns: 120, color: "truecolor", details: [["a", "b"]] }).includes("\x1b[38;2;234;89;55m"));
});

test("Other agent gets the skills and the region's MCP config to add", () => {
  const other = [{ ...findAgent("other"), bin: undefined }];
  for (const region of ["us", "eu"]) {
    const steps = plan(other, region, { env: {} });
    assert.ok(!steps.some((s) => s.mcp));
    assert.deepEqual(steps.filter((s) => s.cmd), skillsInstall(steps));
    assert.ok(skillsInstall(steps)[0].cmd.includes("universal"));
    const snippet = JSON.parse(steps.find((s) => s.snippet).snippet);
    assert.deepEqual(snippet, { mcpServers: { honeybadger: { type: "http", url: MCP_URLS[region] } } });
  }
});

test("Other agent is never found on PATH, so --yes doesn't pick it", () => {
  assert.equal(findBin(findAgent("other").bins), undefined);
});

test("isCI", () => {
  assert.equal(isCI({ CI: "true" }), true);
  assert.equal(isCI({ CI: "1" }), true);
  assert.equal(isCI({ CI: "false" }), false);
  assert.equal(isCI({}), false);
});

test("every agent but Claude Code has a skills CLI name", () => {
  for (const agent of AGENTS) assert.equal(Boolean(agent.skills), agent.id !== "claude", agent.id);
});

test("commandEnv drops the npx settings the wizard was started with, only for npx", () => {
  const base = { PATH: "/bin", npm_config_package: "@honeybadger-io/wizard", npm_config_call: "wizard" };
  const quietNpx = { npm_config_update_notifier: "false" };
  assert.deepEqual(commandEnv("npx", { DISABLE_TELEMETRY: "1" }, base), { ...quietNpx, PATH: "/bin", DISABLE_TELEMETRY: "1" });
  assert.deepEqual(commandEnv("codex", {}, base), base);
  assert.deepEqual(commandEnv("npx", {}, { NPM_CONFIG_CALL: "wizard", PATH: "/bin" }), { ...quietNpx, PATH: "/bin" });
});

test("commandEnv turns off Claude Code's and npm's own network traffic, unless the environment says otherwise", () => {
  assert.equal(commandEnv("claude", {}, {}).CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC, "1");
  assert.equal(commandEnv("claude", {}, { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "0" }).CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC, "0");
  assert.equal(commandEnv("npx", {}, {}).npm_config_update_notifier, "false");
  // npm reads either case
  assert.equal("npm_config_update_notifier" in commandEnv("npx", {}, { NPM_CONFIG_UPDATE_NOTIFIER: "true" }), false);
});

test("nodeAtLeast compares major.minor.patch", () => {
  assert.equal(nodeAtLeast("22.20.0", "22.20.0"), true);
  assert.equal(nodeAtLeast("22.20.0", "24.1.0"), true);
  assert.equal(nodeAtLeast("22.20.0", "22.9.0"), false);
  assert.equal(nodeAtLeast("22.20.0", "20.20.0"), false);
});

// Plugins for Codex, Copilot and Pi, unless the run uses ~/.agents/skills

const on = (...ids) => ids.map((id) => ({ ...findAgent(id), bin: findAgent(id).bins[0] }));
const cmds = (steps) => steps.filter((s) => s.cmd).map((s) => s.cmd.join(" "));
const mcpSteps = (steps) => steps.filter((s) => s.mcp).map(({ mcp, name, url, remove }) => ({ mcp, name, url, remove }));

test("Codex, Copilot and Pi alone get their plugins, as the README installs them", () => {
  const steps = plan(on("codex", "copilot", "pi"), "us", { state: { marketplaces: { codex: [], copilot: [] } }, env: {} });
  assert.deepEqual(cmds(steps), [
    "codex plugin marketplace add honeybadger-io/skills",
    `codex plugin add ${PLUGIN}`,
    "copilot plugin marketplace add honeybadger-io/skills",
    `copilot plugin install ${PLUGIN}`,
    "pi install https://github.com/honeybadger-io/skills",
  ]);
  // Copilot's and Codex's servers come from their plugins
  assert.deepEqual(mcpSteps(steps), [{ mcp: ["pi"], name: "honeybadger", url: MCP_URLS.us, remove: undefined }]);
  assert.ok(!steps.some((s) => s.info));
});

test("an existing honeybadger marketplace is reused", () => {
  const state = { marketplaces: { codex: ["honeybadger"], copilot: ["awesome-copilot", "honeybadger"] } };
  assert.deepEqual(cmds(plan(on("codex", "copilot"), "us", { state, env: {} })), [
    `codex plugin add ${PLUGIN}`,
    `copilot plugin install ${PLUGIN}`,
  ]);
  // Unknown: try to add it, and carry on if that fails because it exists
  const add = plan(on("copilot"), "us", { env: {} }).find((s) => s.cmd.includes("marketplace"));
  assert.equal(add.ignoreFailure, true);
  assert.equal(plan(on("copilot"), "us", { state: { marketplaces: { copilot: [] } }, env: {} })[0].ignoreFailure, false);
});

test("Pi installs a checkout by path", () => {
  assert.equal(piSource({ HONEYBADGER_WIZARD_MARKETPLACE: "/src/skills" }), "/src/skills");
  assert.deepEqual(cmds(plan(on("pi"), "us", { env: { HONEYBADGER_WIZARD_MARKETPLACE: "/src/skills" } })), ["pi install /src/skills"]);
});

test("Copilot on EU adds honeybadger-eu and turns off the plugin's server", () => {
  const steps = plan(on("copilot"), "eu", { state: { marketplaces: { copilot: ["honeybadger"] } }, env: {} });
  assert.deepEqual(mcpSteps(steps), [{ mcp: ["github-copilot-cli"], name: COPILOT_EU_SERVER, url: MCP_URLS.eu, remove: undefined }]);
  assert.deepEqual(cmds(steps), [`copilot plugin install ${PLUGIN}`, "copilot mcp disable honeybadger"]);
  assert.ok(!JSON.stringify(steps).includes(MCP_URLS.us));
});

test("Copilot back on US undoes the EU setup, only when it's there", () => {
  const state = { marketplaces: { copilot: ["honeybadger"] }, servers: { "github-copilot-cli": [COPILOT_EU_SERVER] }, copilotDisabled: true };
  const steps = plan(on("copilot"), "us", { state, env: {} });
  assert.deepEqual(cmds(steps), [`copilot plugin install ${PLUGIN}`, "copilot mcp enable honeybadger"]);
  assert.deepEqual(mcpSteps(steps), [{ mcp: ["github-copilot-cli"], name: COPILOT_EU_SERVER, url: undefined, remove: true }]);
  const clean = plan(on("copilot"), "us", { state: { marketplaces: { copilot: ["honeybadger"] } }, env: {} });
  assert.deepEqual(clean.map((s) => s.cmd?.join(" ") ?? s.mcp), [`copilot plugin install ${PLUGIN}`]);
  // Unknown: turning it on is safe to repeat
  assert.ok(cmds(plan(on("copilot"), "us", { state: { copilotDisabled: null }, env: {} })).includes("copilot mcp enable honeybadger"));
});

test("the shared folder is used when another agent needs it or the skills are already there", () => {
  assert.equal(usesSharedFolder(on("codex", "pi")), false);
  assert.equal(usesSharedFolder(on("codex", "cursor")), true);
  assert.equal(usesSharedFolder([{ ...findAgent("codex"), bin: undefined }]), true);
  assert.equal(usesSharedFolder(on("codex"), { sharedSkills: ["honeybadger-debug-errors"] }), true);
  // Claude Code doesn't read ~/.agents/skills
  assert.equal(usesSharedFolder(on("claude"), { sharedSkills: ["honeybadger-debug-errors"] }), false);
});

test("with the shared folder, installed plugins are removed after the skills and MCP server", () => {
  const state = { plugins: { codex: { installed: true }, pi: { installed: false, sources: [] } } };
  const steps = plan(on("codex", "cursor", "pi"), "us", { state, env: {} });
  const kinds = steps.filter((s) => s.cmd || s.mcp).map((s) => s.cmd?.[0] === "npx" ? "skills" : s.mcp ? "mcp" : s.cmd.join(" "));
  assert.deepEqual(kinds, ["skills", "mcp", `codex plugin remove ${PLUGIN}`]);
  const removal = steps.find((s) => s.cmd?.includes("remove"));
  assert.equal(removal.optional, true);
  assert.equal(steps.find((s) => s.info).info,
    "Codex and Pi share ~/.agents/skills with Cursor, so they skip their plugins to avoid loading the skills twice.");
});

test("found skills keep a plugin agent on the shared folder, and say how to switch", () => {
  const steps = plan(on("codex"), "us", { state: { sharedSkills: ["honeybadger-alarms"], plugins: { codex: { installed: false } } }, env: {} });
  assert.deepEqual(cmds(steps).map((c) => c.split(" ")[0]), ["npx"]);
  assert.match(steps.find((s) => s.info).info, /^Codex reads the Honeybadger skills already in ~\/\.agents\/skills, so it skips the plugin to avoid loading them twice\.\nTo use the plugin, delete the honeybadger-\* folders there/);
});

test("an agent that isn't picked but has the plugin is switched too, keeping its region", () => {
  const state = {
    plugins: { codex: { installed: true }, copilot: { installed: true }, pi: { installed: true, sources: ["https://github.com/honeybadger-io/skills"] } },
    servers: { "github-copilot-cli": [COPILOT_EU_SERVER] },
    copilotDisabled: true,
  };
  const steps = plan(on("cursor"), "us", { state, env: {} });
  assert.deepEqual(steps.find((s) => s.cmd?.[0] === "npx").cmd.slice(7, 11), ["cursor", "codex", "github-copilot", "pi"]);
  assert.deepEqual(mcpSteps(steps), [
    { mcp: ["cursor"], name: "honeybadger", url: MCP_URLS.us, remove: undefined },
    // Codex's plugin server was US; Copilot's EU setup moves to the plain name
    { mcp: ["codex"], name: "honeybadger", url: MCP_URLS.us, remove: undefined },
    { mcp: ["github-copilot-cli"], name: "honeybadger", url: MCP_URLS.eu, remove: undefined },
    { mcp: ["github-copilot-cli"], name: COPILOT_EU_SERVER, url: undefined, remove: true },
  ]);
  assert.deepEqual(cmds(steps).slice(1), [
    `codex plugin remove ${PLUGIN}`,
    `copilot plugin uninstall ${PLUGIN}`,
    "pi remove https://github.com/honeybadger-io/skills",
    "copilot mcp enable honeybadger",
  ]);
  // If the Copilot plugin can't be removed, its server stays off and honeybadger-eu stays
  const copilot = steps.filter((s) => s.group === "copilot");
  assert.equal(copilot.length, 3);
  assert.ok(copilot.every((s) => s.optional));
  // A Codex user entry already sets its region
  const kept = plan(on("cursor"), "eu", { state: { plugins: { codex: { installed: true } }, servers: { codex: ["honeybadger"] } }, env: {} });
  assert.deepEqual(mcpSteps(kept).map((s) => s.mcp), [["cursor"]]);
});

test("Codex gets no server on the US plugin path, where its plugin has it", () => {
  const codex = (steps) => mcpSteps(steps).filter((s) => s.mcp.includes("codex")).map((s) => s.url);
  const state = { marketplaces: { codex: ["honeybadger"] } };
  assert.deepEqual(codex(plan(on("codex"), "us", { state, env: {} })), []);
  assert.deepEqual(codex(plan(on("codex"), "eu", { state, env: {} })), [MCP_URLS.eu]);
  // A user entry overrides the plugin's server, so it's replaced: it may be an earlier EU setup
  assert.deepEqual(codex(plan(on("codex"), "us", { state: { ...state, servers: { codex: ["honeybadger"] } }, env: {} })), [MCP_URLS.us]);
  // No plugin with the shared folder, or without the CLI
  assert.deepEqual(codex(plan(on("codex", "cursor"), "us", { env: {} })), [MCP_URLS.us]);
  assert.deepEqual(codex(plan([{ ...findAgent("codex"), bin: undefined }], "us", { env: {} })), [MCP_URLS.us]);
});

test("the wizard warns before add-mcp rewrites a Codex config.toml that has comments", () => {
  const warns = (agents, region, state) => plan(agents, region, { state: { codexComments: true, ...state }, env: {} })
    .some((s) => /config\.toml has comments/.test(s.info ?? ""));
  assert.equal(warns(on("codex"), "eu"), true);
  assert.equal(warns(on("codex", "cursor"), "us"), true);
  // Nothing is written to it
  assert.equal(warns(on("codex"), "us"), false);
  assert.equal(warns(on("cursor"), "us"), false);
  // An unpicked Codex that keeps its plugin's server
  assert.equal(warns(on("cursor"), "us", { plugins: { codex: { installed: true } } }), true);
  assert.equal(warns(on("cursor"), "us", { plugins: { codex: { installed: true } }, servers: { codex: ["honeybadger"] } }), false);
  assert.equal(plan(on("codex"), "eu", { env: {} }).some((s) => /comments/.test(s.info ?? "")), false);
});

test("codexConfigHasComments reads Codex's config.toml", () => {
  const dir = tmp();
  assert.equal(codexConfigHasComments({ CODEX_HOME: dir }), false);
  writeFileSync(join(dir, "config.toml"), 'model = "x"\n');
  assert.equal(codexConfigHasComments({ CODEX_HOME: dir }), false);
  writeFileSync(join(dir, "config.toml"), '# mine\nmodel = "x"\n');
  assert.equal(codexConfigHasComments({ CODEX_HOME: dir }), true);
});

test("global Amp removes its server away from the project, whose server amp mcp remove would take first", () => {
  const remove = plan(on("amp"), "us", { root: "/r", env: {} }).find((s) => s.cmd?.join(" ") === "amp mcp remove honeybadger");
  assert.equal(remove.cwd, tmpdir());
  assert.equal(remove.ignoreFailure, true);
});

test("a plugin the wizard couldn't check isn't removed; the user gets the commands", () => {
  const state = { plugins: { codex: { installed: null }, copilot: { installed: null } }, copilotDisabled: true };
  const steps = plan(on("codex", "copilot", "cursor"), "us", { state, env: {} });
  assert.ok(!cmds(steps).some((c) => c.includes("remove") || c.includes("uninstall") || c.includes("enable")));
  assert.deepEqual(steps.filter((s) => s.manual).map((s) => s.manual.map((c) => c.join(" "))), [
    [`codex plugin remove ${PLUGIN}`],
    [`copilot plugin uninstall ${PLUGIN}`, "copilot mcp enable honeybadger", `copilot mcp remove ${COPILOT_EU_SERVER}`],
  ]);
});

test("Claude Code alone ignores the shared folder and other agents' plugins", () => {
  const state = { sharedSkills: ["honeybadger-alarms"], plugins: { codex: { installed: true } } };
  assert.deepEqual(cmds(plan(on("claude"), "us", { state, env: {} })), [
    "claude plugin marketplace add honeybadger-io/skills",
    `claude plugin install ${PLUGIN} --config mcp_url=${MCP_URLS.us}`,
  ]);
});

test("honeybadgerSkillsIn finds folders and symlinks, even broken ones", { skip: process.platform === "win32" }, () => {
  const dir = tmp();
  mkdirSync(join(dir, "honeybadger-alarms"));
  mkdirSync(join(dir, "other-skill"));
  symlinkSync(join(dir, "missing"), join(dir, "honeybadger-debug-errors"));
  assert.deepEqual(honeybadgerSkillsIn([dir, join(dir, "nope")]).sort(), ["honeybadger-alarms", "honeybadger-debug-errors"]);
});

test("copilotDisablesHoneybadger reads Copilot's settings", () => {
  const dir = tmp();
  assert.equal(copilotDisablesHoneybadger({ COPILOT_HOME: dir }), false);
  writeFileSync(join(dir, "settings.json"), JSON.stringify({ disabledMcpServers: ["honeybadger"] }));
  assert.equal(copilotDisablesHoneybadger({ COPILOT_HOME: dir }), true);
  writeFileSync(join(dir, "settings.json"), "{ not json");
  assert.equal(copilotDisablesHoneybadger({ COPILOT_HOME: dir }), null);
});

// Output recorded from codex-cli 0.172, @github/copilot 1.0.118 and @earendil-works/pi-coding-agent 1.7.0
test("parsers read each CLI's list output, and return null for anything else", () => {
  assert.deepEqual(parseMarketplaces('{"marketplaces":[{"name":"honeybadger","root":"/x"}]}'), ["honeybadger"]);
  assert.deepEqual(parseMarketplaces('[{"name":"awesome-copilot","source":"GitHub: github/awesome-copilot","isDefault":true}]'), ["awesome-copilot"]);
  assert.equal(parseMarketplaces("Error"), null);

  const codex = (installed) => JSON.stringify({ installed: [{ pluginId: PLUGIN, installed, enabled: true }], available: [] });
  assert.deepEqual(parseCodexPlugins(codex(true)), { installed: true });
  assert.deepEqual(parseCodexPlugins(codex(false)), { installed: false });
  assert.equal(parseCodexPlugins("{}"), null);

  const copilot = (enabled) => JSON.stringify([
    { name: "computer-use", enabled: false, source: "builtin", marketplace: "", version: "0.1.97" },
    { name: "honeybadger", enabled, source: "marketplace", marketplace: "honeybadger", version: "0.4.0" },
  ]);
  assert.deepEqual(parseCopilotPlugins(copilot(true)), { installed: true });
  // An uninstalled local plugin stays listed, turned off
  assert.deepEqual(parseCopilotPlugins(copilot(false)), { installed: false });
  assert.equal(parseCopilotPlugins('{"plugins":[]}'), null);

  const github = "https://github.com/honeybadger-io/skills";
  assert.deepEqual(parsePiPackages("No packages installed.\n", github), { installed: false, sources: [] });
  assert.deepEqual(parsePiPackages(`User packages:\n  npm:other\n  ${github}\n`, github), { installed: true, sources: [github] });
  // A checkout is listed by a path relative to Pi's settings, then the resolved path
  assert.deepEqual(
    parsePiPackages("User packages:\n  ../../src/skills\n    /src/skills\n", "/src/skills"),
    { installed: true, sources: ["/src/skills"] },
  );
  // A Git package is listed with Pi's clone below it; pi remove needs the Git source
  assert.deepEqual(
    parsePiPackages(`User packages:\n  ${github}\n    /home/me/.pi/agent/git/github.com/honeybadger-io/skills\n`, "/src/skills"),
    { installed: true, sources: [github] },
  );
  // Only global packages count
  assert.deepEqual(parsePiPackages(`Project packages:\n  ${github}\n`, github), { installed: false, sources: [] });
  assert.equal(parsePiPackages("something new\n", github), null);
});

test("MCP servers can be added under any name, listed and removed", () => {
  const home = tmp();
  const install = new URL("../src/install.js", import.meta.url).href;
  const script = `
    const { addMcpServer, mcpServerNames, removeMcpServer } = await import(${JSON.stringify(install)});
    addMcpServer(["github-copilot-cli"], "honeybadger-eu", ${JSON.stringify(MCP_URLS.eu)});
    addMcpServer(["github-copilot-cli"], "honeybadger", ${JSON.stringify(MCP_URLS.us)});
    const before = await mcpServerNames(["github-copilot-cli", "codex"]);
    removeMcpServer(["github-copilot-cli"], "honeybadger-eu");
    removeMcpServer(["github-copilot-cli"], "honeybadger-eu");
    console.log(JSON.stringify({ before, after: await mcpServerNames(["github-copilot-cli"]) }));
  `;
  const out = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
    env: { ...process.env, HOME: home, USERPROFILE: home, COPILOT_HOME: join(home, ".copilot"), CODEX_HOME: join(home, ".codex") },
    encoding: "utf8",
  });
  const { before, after } = JSON.parse(out);
  assert.deepEqual(before["github-copilot-cli"].sort(), ["honeybadger", "honeybadger-eu"]);
  assert.deepEqual(before.codex, []);
  assert.deepEqual(after["github-copilot-cli"], ["honeybadger"]);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(home, ".copilot", "mcp-config.json"), "utf8")).mcpServers), ["honeybadger"]);
});

test("a plugin agent without its CLI says why it uses ~/.agents/skills, and what it moves", () => {
  const info = (agents) => plan(agents, "us", { env: {} }).find((s) => s.info)?.info;
  const pi = { ...findAgent("pi"), bin: undefined };
  assert.equal(info([...on("claude", "codex"), pi]),
    "Pi isn't on the PATH, so the wizard can't install its plugin. It uses ~/.agents/skills instead.\n" +
    "Codex reads that folder too, so it skips the plugin to avoid loading the skills twice.");
  assert.equal(info([pi]),
    "Pi isn't on the PATH, so the wizard can't install its plugin. It uses ~/.agents/skills instead.");
  assert.equal(info([{ ...findAgent("codex"), bin: undefined }, pi]),
    "Codex and Pi aren't on the PATH, so the wizard can't install their plugins. They use ~/.agents/skills instead.");
  assert.equal(info(on("cursor")), undefined);
});

test("Codex's marketplace is added only when the list shows it's missing, since adding replaces one", () => {
  assert.deepEqual(cmds(plan(on("codex"), "us", { env: {} })), [`codex plugin add ${PLUGIN}`]);
  assert.equal(cmds(plan(on("codex"), "us", { state: { marketplaces: { codex: [] } }, env: {} }))[0],
    "codex plugin marketplace add honeybadger-io/skills");
});

test("Copilot back on US keeps honeybadger-eu if turning honeybadger on fails", () => {
  const state = { marketplaces: { copilot: ["honeybadger"] }, servers: { "github-copilot-cli": [COPILOT_EU_SERVER] }, copilotDisabled: true };
  const cleanup = plan(on("copilot"), "us", { state, env: {} }).slice(1);
  assert.deepEqual(cleanup.map((s) => [s.group, s.optional]), [["copilot", true], ["copilot", true]]);
});

test("Pi matches only this repo's package", () => {
  for (const source of ["git:github.com/honeybadger-io/skills", "https://github.com/honeybadger-io/skills.git", "git:github.com/honeybadger-io/skills@v1", "https://github.com/honeybadger-io/skills@joshuap/wizard-plugins"]) {
    assert.equal(parsePiPackages(`User packages:\n  ${source}\n`, "/src/skills").installed, true, source);
  }
  for (const source of ["../../honeybadger-io/skills-tools", "https://github.com/honeybadger-io/skills-tools", "npm:honeybadger-io/skills"]) {
    assert.equal(parsePiPackages(`User packages:\n  ${source}\n`, "/src/skills").installed, false, source);
  }
});

test("agents the wizard can't fix itself get the commands to run", () => {
  // Not picked, and its plugin couldn't be checked
  const unchecked = plan(on("cursor"), "us", { state: { plugins: { codex: { installed: null } } }, env: {} });
  assert.deepEqual(unchecked.filter((s) => s.manual).map((s) => s.manual), [[
    ["codex", "mcp", "add", "honeybadger", "--url", MCP_URLS.us],
    ["codex", "plugin", "remove", PLUGIN],
  ]]);
  // An existing Codex entry already sets its server
  const withEntry = plan(on("cursor"), "us", { state: { plugins: { codex: { installed: null } }, servers: { codex: ["honeybadger"] } }, env: {} });
  assert.deepEqual(withEntry.find((s) => s.manual).manual, [["codex", "plugin", "remove", PLUGIN]]);
  // An unpicked Copilot keeps the server its plugin setup used
  const copilotManual = (servers) =>
    plan(on("cursor"), "us", { state: { plugins: { copilot: { installed: null } }, servers }, env: {} }).find((s) => s.manual).manual;
  assert.deepEqual(copilotManual({ "github-copilot-cli": [COPILOT_EU_SERVER] }), [["copilot", "plugin", "uninstall", PLUGIN]]);
  assert.deepEqual(copilotManual({}), [
    ["copilot", "mcp", "add", "--transport", "http", "honeybadger", MCP_URLS.us],
    ["copilot", "plugin", "uninstall", PLUGIN],
  ]);
  // Copilot without its CLI, after an EU plugin setup turned honeybadger off
  const copilot = [{ ...findAgent("copilot"), bin: undefined }];
  assert.deepEqual(plan(copilot, "us", { state: { copilotDisabled: true }, env: {} }).filter((s) => s.manual).map((s) => s.manual),
    [[["copilot", "mcp", "enable", "honeybadger"]]]);
  assert.ok(!plan(copilot, "us", { state: { copilotDisabled: false }, env: {} }).some((s) => s.manual));
});

// Project scope: skills and MCP config in the repo, no plugins

const project = (agents, region = "us", state = {}) => plan(agents, region, { scope: "project", root: "/r", state, env: {} });

test("project scope installs every agent's skills in the repo with one skills CLI run", () => {
  const installs = skillsInstall(project(on("claude", "codex", "cursor", "copilot", "pi")));
  assert.equal(installs.length, 1);
  assert.deepEqual(installs[0].cmd, [
    "npx", "-y", SKILLS_CLI, "add", REPO,
    "--agent", "claude-code", "codex", "cursor", "github-copilot", "pi", "--skill", "*", "--yes",
  ]);
  assert.equal(installs[0].env.DISABLE_TELEMETRY, "1");
  assert.equal(installs[0].cwd, "/r");
  assert.deepEqual(installs[0].writes, [".agents/skills", ".claude/skills", "skills-lock.json"]);
  assert.deepEqual(skillsInstall(project(on("codex")))[0].writes, [".agents/skills", "skills-lock.json"]);
  // The skills CLI copies Claude Code's skills straight into .claude/skills when it's the only agent
  assert.deepEqual(skillsInstall(project(on("claude")))[0].writes, [".claude/skills", "skills-lock.json"]);
});

test("project scope writes each agent's MCP config locally", () => {
  const mcp = project(on("claude", "codex", "cursor", "copilot", "pi")).filter((s) => s.mcp);
  assert.equal(mcp.length, 1);
  assert.deepEqual(mcp[0].mcp, ["claude-code", "codex", "cursor", "github-copilot-cli", "pi"]);
  assert.equal(mcp[0].local, true);
  assert.equal(mcp[0].cwd, "/r");
  assert.equal(mcp[0].url, MCP_URLS.us);
  assert.equal(mcp[0].name, "honeybadger");
  // The summary title says it's for this project
  assert.equal(mcp[0].title, "Adding the MCP server to Claude Code, Codex, Cursor, GitHub Copilot CLI, and Pi");
  assert.equal(project(on("cursor"), "eu").find((s) => s.mcp).url, MCP_URLS.eu);
});

test("Antigravity CLI gets the skills in ~/.agents/skills and the MCP server in its global config", () => {
  for (const region of ["us", "eu"]) {
    const steps = plan(on("antigravity"), region, { env: {} });
    assert.deepEqual(skillsInstall(steps)[0].cmd, [
      "npx", "-y", SKILLS_CLI, "add", REPO, "--global", "--agent", "antigravity-cli", "--skill", "*", "--yes",
    ]);
    assert.deepEqual(mcpSteps(steps), [{ mcp: ["antigravity"], name: "honeybadger", url: MCP_URLS[region], remove: undefined }]);
  }
  // Without --add-dir, agy can start with no active workspace.
  assert.deepEqual(findAgent("antigravity").launch("hi", "/app"), ["--add-dir", "/app", "-i", "hi"]);
});

test("project scope gives Antigravity CLI .agents/skills and .agents/mcp_config.json", () => {
  const steps = project(on("antigravity", "cursor"), "eu");
  assert.deepEqual(skillsInstall(steps)[0].cmd.slice(5), ["--agent", "antigravity-cli", "cursor", "--skill", "*", "--yes"]);
  const mcp = steps.filter((s) => s.mcp);
  assert.deepEqual(mcp.map(({ mcp, local, url }) => ({ mcp, local, url })), [{ mcp: ["antigravity", "cursor"], local: true, url: MCP_URLS.eu }]);
});

test("addMcpServer writes Antigravity's project config, keeping its other servers and comments", () => {
  const home = tmp();
  const dir = tmp();
  const file = join(dir, ".agents", "mcp_config.json");
  const install = new URL("../src/install.js", import.meta.url).href;
  const run = (url) => execFileSync(process.execPath, ["--input-type=module", "-e", `
    const { addMcpServer } = await import(${JSON.stringify(install)});
    console.log(JSON.stringify(addMcpServer(["antigravity"], "honeybadger", ${JSON.stringify(url)}, { local: true, cwd: ${JSON.stringify(dir)} })));
  `], { env: { ...process.env, HOME: home, USERPROFILE: home }, encoding: "utf8" });

  // A new file
  assert.deepEqual(JSON.parse(run(MCP_URLS.eu)), [file]);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { mcpServers: { honeybadger: { url: MCP_URLS.eu } } });

  // An existing file with comments and a trailing comma, which Antigravity accepts
  writeFileSync(file, `{\n  // team servers\n  "mcpServers": {\n    "other": { "command": "x" },\n    "honeybadger": { "serverUrl": "${MCP_URLS.eu}" },\n  },\n}\n`);
  run(MCP_URLS.us);
  const text = readFileSync(file, "utf8");
  assert.match(text, /\/\/ team servers/);
  assert.match(text, /"other": \{ "command": "x" \}/);
  assert.match(text, new RegExp(`"url": "${MCP_URLS.us}"`));
  assert.doesNotMatch(text, /serverUrl/);
  assert.doesNotMatch(text, /eu-mcp/);
  // Nothing global: add-mcp's Antigravity config is in the home directory
  assert.ok(!existsSync(join(home, ".gemini")));
});

test("addMcpServer writes url, not serverUrl, to Antigravity's global config, and leaves other servers alone", () => {
  const home = tmp();
  const file = join(home, ".gemini", "config", "mcp_config.json");
  const install = new URL("../src/install.js", import.meta.url).href;
  const run = (url) => execFileSync(process.execPath, ["--input-type=module", "-e", `
    const { addMcpServer } = await import(${JSON.stringify(install)});
    try {
      console.log(JSON.stringify(addMcpServer(["antigravity"], "honeybadger", ${JSON.stringify(url)})));
    } catch (err) {
      console.log(JSON.stringify({ error: err.message }));
    }
  `], { env: { ...process.env, HOME: home, USERPROFILE: home }, encoding: "utf8" });

  // No file yet
  assert.deepEqual(JSON.parse(run(MCP_URLS.eu)), [file]);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { mcpServers: { honeybadger: { url: MCP_URLS.eu } } });

  // An entry add-mcp wrote with serverUrl, next to servers of other kinds
  const other = { command: "npx", args: ["-y", "x"], env: { A: "1" } };
  const remote = { serverUrl: "https://example.com/mcp", headers: { "X-Key": "k" } };
  writeFileSync(file, JSON.stringify({ mcpServers: { other, remote, honeybadger: { serverUrl: MCP_URLS.eu } } }, null, 2));
  run(MCP_URLS.eu);
  const once = readFileSync(file, "utf8");
  assert.deepEqual(JSON.parse(once).mcpServers, { other, remote, honeybadger: { url: MCP_URLS.eu } });

  // Running again changes nothing
  run(MCP_URLS.eu);
  assert.equal(readFileSync(file, "utf8"), once);

  // A file it can't read is left alone, and the error names it
  writeFileSync(file, "{ not json");
  assert.match(JSON.parse(run(MCP_URLS.eu)).error, /Couldn't update .*mcp_config\.json/);
  assert.equal(readFileSync(file, "utf8"), "{ not json");
});

test("addMcpServer refuses an Antigravity project config it can't read, and leaves it alone", () => {
  const dir = tmp();
  const file = join(dir, ".agents", "mcp_config.json");
  mkdirSync(join(dir, ".agents"));
  for (const content of ["{ not json", "[]", `{ "mcpServers": [] }`]) {
    writeFileSync(file, content);
    assert.throws(() => addMcpServer(["antigravity"], "honeybadger", MCP_URLS.us, { local: true, cwd: dir }), /Couldn't update .*mcp_config\.json/);
    assert.equal(readFileSync(file, "utf8"), content);
  }
});

test("addMcpServer adds to any Antigravity project config Antigravity reads", () => {
  const dir = tmp();
  const file = join(dir, ".agents", "mcp_config.json");
  mkdirSync(join(dir, ".agents"));
  const add = () => addMcpServer(["antigravity"], "honeybadger", MCP_URLS.us, { local: true, cwd: dir });
  const servers = (text) => parseJsonc(text.replace(/^﻿/, ""), [], { allowTrailingComma: true }).mcpServers;
  const cases = [
    // Empty, whitespace, or only a comment
    ["", (t) => assert.equal(t, `{\n  "mcpServers": {\n    "honeybadger": {\n      "url": "${MCP_URLS.us}"\n    }\n  }\n}\n`)],
    ["  \n", () => {}],
    ["// servers go here\n", (t) => assert.match(t, /^\/\/ servers go here\n\{/)],
    // Another server and no honeybadger entry yet
    [`{\n  "mcpServers": {\n    "other": { "command": "x" }\n  }\n}\n`, (t) => assert.deepEqual(Object.keys(servers(t)), ["other", "honeybadger"])],
    // Windows line endings, with no final newline, and a byte order mark
    [`﻿{\r\n  "mcpServers": {}\r\n}`, (t) => {
      assert.ok(t.startsWith("﻿{"));
      assert.doesNotMatch(t, /[^\r]\n/);
      assert.ok(t.endsWith("}\r\n"));
    }],
  ];
  for (const [content, check] of cases) {
    writeFileSync(file, content);
    add();
    const text = readFileSync(file, "utf8");
    assert.deepEqual(servers(text).honeybadger, { url: MCP_URLS.us }, JSON.stringify(content));
    check(text);
  }
});

test("project scope never installs or removes plugins", () => {
  const state = {
    plugins: { codex: { installed: true }, copilot: { installed: true }, pi: { installed: true, sources: ["x"] }, claude: { installed: true } },
    servers: { "github-copilot-cli": [COPILOT_EU_SERVER] },
    copilotDisabled: true,
    marketplaces: {},
  };
  for (const agents of [everyone(), on("codex", "copilot", "pi"), AGENTS.map((a) => ({ ...a, bin: undefined }))]) {
    const steps = project(agents, "us", state);
    for (const step of steps) {
      const words = [...(step.cmd ?? []), ...(step.manual ?? []).flat()];
      assert.ok(!words.some((w) => ["plugin", "enable", "disable", "install"].includes(w)), JSON.stringify(step));
      if (step.mcp) assert.equal(step.local, true);
      assert.ok(!step.remove);
    }
  }
});

test("project scope gives Amp a workspace server", () => {
  const steps = project(on("amp"));
  assert.deepEqual(steps.filter((s) => s.cmd?.[0] === "amp").map((s) => s.cmd.join(" ")), [`amp mcp add --workspace honeybadger ${MCP_URLS.us}`]);
  const amp = steps.find((s) => s.cmd?.[0] === "amp");
  assert.equal(amp.cwd, "/r");
  assert.deepEqual(amp.writes, [".amp/settings.json"]);
  // amp mcp add refuses an existing name. amp mcp remove has no --workspace and falls back to the global
  // settings, so it only runs when the project already has the server.
  const again = project(on("amp"), "us", { projectFiles: { ampServer: true } }).filter((s) => s.cmd?.[0] === "amp");
  assert.deepEqual(again.map((s) => s.cmd.join(" ")), ["amp mcp remove honeybadger", `amp mcp add --workspace honeybadger ${MCP_URLS.us}`]);
  assert.equal(again[0].cwd, "/r");
  assert.ok(!again[0].ignoreFailure);
  const manual = project([{ ...findAgent("amp"), bin: undefined }]);
  assert.ok(!cmds(manual).some((c) => c.startsWith("amp")));
  assert.deepEqual(manual.find((s) => s.manual).manual, [["amp", "mcp", "add", "--workspace", "honeybadger", MCP_URLS.us]]);
  assert.deepEqual(project([{ ...findAgent("amp"), bin: undefined }], "us", { projectFiles: { ampServer: true } }).find((s) => s.manual).manual,
    [["amp", "mcp", "remove", "honeybadger"], ["amp", "mcp", "add", "--workspace", "honeybadger", MCP_URLS.us]]);
});

test("ampHasServer reads the project's Amp settings", () => {
  const dir = tmp();
  assert.equal(ampHasServer(dir), false);
  mkdirSync(join(dir, ".amp"));
  writeFileSync(join(dir, ".amp", "settings.json"), JSON.stringify({ "amp.mcpServers": { other: {} } }));
  assert.equal(ampHasServer(dir), false);
  writeFileSync(join(dir, ".amp", "settings.json"), JSON.stringify({ "amp.mcpServers": { honeybadger: { url: "x" } } }));
  assert.equal(ampHasServer(dir), true);
});

test("Claude Code doesn't create .mcp.json beside .github/mcp.json", () => {
  const steps = project(on("claude", "copilot"), "us", { projectFiles: { githubMcp: true, mcpJson: false } });
  assert.deepEqual(steps.find((s) => s.mcp).mcp, ["github-copilot-cli"]);
  const snippet = steps.find((s) => s.snippet);
  assert.match(snippet.title, /Claude Code/);
  assert.equal(snippet.url, MCP_URLS.us);
  // Claude Code alone: no add-mcp step at all
  assert.ok(!project(on("claude"), "us", { projectFiles: { githubMcp: true, mcpJson: false } }).some((s) => s.mcp));
  // With .mcp.json already there, add-mcp writes it as usual
  assert.deepEqual(project(on("claude", "copilot"), "us", { projectFiles: { githubMcp: true, mcpJson: true } }).find((s) => s.mcp).mcp,
    ["claude-code", "github-copilot-cli"]);
});

test("project scope keeps the Other agent snippet and Pi's login", () => {
  const steps = project([...on("pi"), { ...findAgent("other"), bin: undefined }]);
  assert.ok(steps.some((s) => s.snippet && s.title.includes("other agent")));
  assert.ok(steps.some((s) => s.manual?.[0].join(" ") === "pi mcp login honeybadger"));
});

test("global scope is unchanged", () => {
  assert.deepEqual(plan(on("codex", "cursor"), "us", { env: {} }), plan(on("codex", "cursor"), "us", { scope: "global", env: {} }));
});

test("project scope notes global setups that load the skills twice", () => {
  const state = { sharedSkills: ["honeybadger-alarms"], plugins: { codex: { installed: true }, claude: { installed: true } } };
  const steps = project(on("codex", "claude", "amp", "copilot", "pi", "cursor"), "us", state);
  const notes = steps.filter((s) => s.info).map((s) => s.info);
  assert.equal(notes.length, 3);
  // One Codex note for both global setups
  assert.ok(notes.some((n) => n.startsWith("Codex also has the Honeybadger plugin and the skills in ~/.agents/skills")));
  for (const start of ["Claude Code also has", "Amp uses"]) assert.ok(notes.some((n) => n.startsWith(start)), start);
  // Claude Code uses one server for one URL, the project's once approved
  assert.ok(!notes.some((n) => n.includes("two Honeybadger MCP servers")));
  // Cursor's behavior with both copies is unverified, so no note
  assert.ok(!notes.some((n) => /Copilot|Pi\b|Cursor/.test(n)));
  const codex = (state) => project(on("codex"), "us", state).find((s) => s.info).info;
  assert.match(codex({ sharedSkills: ["honeybadger-alarms"] }), /^Codex also loads the Honeybadger skills in ~\/\.agents\/skills/);
  assert.match(codex({ plugins: { codex: { installed: true } } }), /^Codex also has the Honeybadger plugin, so/);
  assert.ok(notes.some((n) => n.includes(`codex plugin remove ${PLUGIN}`)));
  assert.ok(notes.some((n) => n.includes(`claude plugin uninstall ${PLUGIN}`)));
  // Notes come before the skills step
  assert.ok(steps.findIndex((s) => s.info) < steps.findIndex((s) => s.cmd));
  // Only for picked agents
  assert.ok(!project(on("cursor"), "us", state).some((s) => s.info?.startsWith("Codex")));
});

test("project scope adds no notes without a global setup", () => {
  assert.ok(!project(everyone()).some((s) => s.info));
  assert.ok(!project(everyone(), "us", { plugins: { codex: { installed: false }, claude: { installed: null } } }).some((s) => s.info));
});

test("parseClaudePlugins", () => {
  const list = (scope, enabled = true) => JSON.stringify([{ id: PLUGIN, scope, enabled }, { id: "other@x", scope: "user", enabled: true }]);
  assert.deepEqual(parseClaudePlugins(list("user")), { installed: true });
  assert.deepEqual(parseClaudePlugins(list("user", false)), { installed: false });
  assert.deepEqual(parseClaudePlugins(list("project")), { installed: false });
  assert.equal(parseClaudePlugins("nope"), null);
  assert.equal(parseClaudePlugins("{}"), null);
});

test("findRepo says whether there's a git repo, from the one git command repoRoot runs", () => {
  const dir = tmp();
  execFileSync("git", ["init", "-q"], { cwd: dir });
  assert.deepEqual(findRepo(dir), { root: realpathSync(dir), git: true });
  const plain = tmp();
  assert.deepEqual(findRepo(plain), { root: plain, git: false });
});

test("repoRoot finds the git root from a subdirectory, or keeps the directory outside git", () => {
  const dir = tmp();
  execFileSync("git", ["init", "-q"], { cwd: dir });
  mkdirSync(join(dir, "a", "b"), { recursive: true });
  assert.equal(repoRoot(join(dir, "a", "b")), realpathSync(dir));
  const plain = tmp();
  assert.equal(repoRoot(plain), plain);
});

test("repoRoot returns undefined when git takes too long, rather than guessing the directory", { skip: process.platform === "win32" }, () => {
  const bin = tmp();
  // Ignores SIGTERM, as a stuck git might
  writeFileSync(join(bin, "git"), "#!/bin/sh\ntrap '' TERM\nsleep 5\n", { mode: 0o755 });
  const path = process.env.PATH;
  process.env.PATH = `${bin}${delimiter}${path}`;
  try {
    const started = Date.now();
    assert.equal(repoRoot(tmp(), 500), undefined);
    assert.ok(Date.now() - started < 3000);
    // git answered, but left a process holding its output past the timeout
    writeFileSync(join(bin, "git"), "#!/bin/sh\n(sleep 5) &\necho /the/root\n", { mode: 0o755 });
    assert.equal(repoRoot(tmp(), 500), resolve("/the/root"));
  } finally {
    process.env.PATH = path;
  }
});

test("uncommittedChanges returns null when git takes too long, rather than reporting a clean tree", { skip: process.platform === "win32" }, () => {
  const bin = tmp();
  writeFileSync(join(bin, "git"), "#!/bin/sh\nsleep 5\n", { mode: 0o755 });
  const path = process.env.PATH;
  process.env.PATH = `${bin}${delimiter}${path}`;
  try {
    assert.equal(uncommittedChanges(500), null);
  } finally {
    process.env.PATH = path;
  }
});

test("--scope rejects unknown values", () => {
  const wizard = fileURLToPath(new URL("../bin/wizard.js", import.meta.url));
  let result;
  try {
    execFileSync(process.execPath, [wizard, "--scope", "team"], { encoding: "utf8", stdio: "pipe", env: { ...process.env, HOME: tmp() } });
  } catch (err) {
    result = err;
  }
  assert.equal(result?.status, 1);
  assert.match(result.stderr, /Unknown scope "team"\. Use global or project\./);
});

test("--help wraps the agent ids to 80 columns, and the unknown agent error lists every id on one line", () => {
  const wizard = fileURLToPath(new URL("../bin/wizard.js", import.meta.url));
  const env = { ...process.env, HOME: tmp() };
  const help = execFileSync(process.execPath, [wizard, "--help"], { encoding: "utf8", env });
  const ids = help.split("\n").filter((line) => /\bclaude, |\bother$/.test(line));
  assert.ok(ids.length >= 2);
  for (const line of ids) assert.ok(line.length <= 80, line);
  for (const agent of AGENTS) assert.match(help, new RegExp(`\\b${agent.id}\\b`));
  let result;
  try {
    execFileSync(process.execPath, [wizard, "--agent", "nope"], { encoding: "utf8", stdio: "pipe", env });
  } catch (err) {
    result = err;
  }
  assert.equal(result?.status, 1);
  assert.equal(result.stderr.trim(), `Unknown agent "nope". Use one of: ${AGENTS.map((a) => a.id).join(", ")}.`);
});

test("projectPaths lists written files relative to the root, once each", () => {
  assert.deepEqual(
    projectPaths("/r", [".agents/skills", "skills-lock.json", "/r/.cursor/mcp.json", "/r/.mcp.json", "/r/.mcp.json", ".agents/skills"]),
    [".agents/skills", "skills-lock.json", ".cursor/mcp.json", ".mcp.json"],
  );
});

test("from a subdirectory, project commands for the user start at the root", () => {
  const steps = plan([...on("pi"), { ...findAgent("amp"), bin: undefined }], "us", { scope: "project", root: "/r", cwd: "/r/sub", state: {}, env: {} });
  assert.deepEqual(steps.filter((s) => s.manual).map((s) => s.manual[0]), [["cd", "/r"], ["cd", "/r"]]);
  assert.deepEqual(steps.find((s) => s.manual && s.title.includes("Amp")).manual.slice(1), [["amp", "mcp", "add", "--workspace", "honeybadger", MCP_URLS.us]]);
  // At the root, no cd
  const atRoot = plan(on("pi"), "us", { scope: "project", root: "/r", cwd: "/r", state: {}, env: {} });
  assert.deepEqual(atRoot.find((s) => s.manual).manual, [["pi", "mcp", "login", "honeybadger"]]);
});

test("homePath shows the home directory as ~", () => {
  assert.equal(homePath("/home/me/app", "/home/me"), "~/app");
  assert.equal(homePath("/home/me", "/home/me"), "~");
  assert.equal(homePath("/home/meme/app", "/home/me"), "/home/meme/app");
  assert.equal(homePath("/srv/app", "/home/me"), "/srv/app");
});

test("project scope notes Copilot's global setup that hides the project's server", () => {
  const note = (state) => project(on("copilot"), "us", state).find((s) => s.info)?.info;
  assert.equal(note({}), undefined);
  assert.equal(note({ plugins: { copilot: { installed: null } }, copilotDisabled: null }), undefined);
  assert.match(note({ plugins: { copilot: { installed: true } } }), /plugin.*copilot plugin uninstall honeybadger@honeybadger$/s);
  assert.match(note({ copilotDisabled: true }), /turned off.*copilot mcp enable honeybadger$/s);
  assert.match(note({ plugins: { copilot: { installed: true } }, copilotDisabled: true }),
    /copilot plugin uninstall honeybadger@honeybadger && copilot mcp enable honeybadger$/);
  // Not picked: no note
  assert.ok(!project(on("cursor"), "us", { plugins: { copilot: { installed: true } } }).some((s) => s.info));
});

test("Amp's project remove step reports the file it changes", () => {
  const remove = project(on("amp"), "us", { projectFiles: { ampServer: true } }).find((s) => s.cmd?.join(" ") === "amp mcp remove honeybadger");
  assert.deepEqual(remove.writes, [".amp/settings.json"]);
});

test("addMcpServer reports the paths it wrote before a failure", () => {
  const home = tmp();
  const dir = tmp();
  // An unreadable Codex config makes the second agent fail
  mkdirSync(join(dir, ".codex"));
  writeFileSync(join(dir, ".codex", "config.toml"), "not = [valid");
  const install = new URL("../src/install.js", import.meta.url).href;
  const script = `
    const { addMcpServer } = await import(${JSON.stringify(install)});
    try {
      addMcpServer(["cursor", "codex", "pi"], "honeybadger", ${JSON.stringify(MCP_URLS.us)}, { local: true, cwd: ${JSON.stringify(dir)} });
      console.log("no error");
    } catch (err) {
      console.log(JSON.stringify(err.written));
    }
  `;
  const out = execFileSync(process.execPath, ["--input-type=module", "-e", script], {
    env: { ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: join(home, ".codex") },
    encoding: "utf8",
  });
  assert.deepEqual(JSON.parse(out), [join(dir, ".cursor/mcp.json")]);
});

test("shellQuote keeps paths literal in printed commands", () => {
  assert.equal(shellQuote("/work/app", "linux"), "/work/app");
  assert.equal(shellQuote("/work/my app", "linux"), "'/work/my app'");
  assert.equal(shellQuote("/work/$app", "darwin"), "'/work/$app'");
  assert.equal(shellQuote("it's", "linux"), "'it'\\''s'");
  assert.equal(shellQuote("*", "linux"), "'*'");
  // Windows shells don't take single quotes
  assert.equal(shellQuote("C:\\my app", "win32"), '"C:\\my app"');
});

test("project scope refuses a project root that is the home directory", () => {
  const home = tmp();
  execFileSync("git", ["init", "-q"], { cwd: home });
  mkdirSync(join(home, "app"));
  const wizard = fileURLToPath(new URL("../bin/wizard.js", import.meta.url));
  let result;
  try {
    execFileSync(process.execPath, [wizard, "--scope", "project", "--agent", "codex", "--region", "us", "--yes", "--dry-run"],
      { cwd: join(home, "app"), encoding: "utf8", stdio: "pipe", env: { ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: join(home, ".codex") } });
  } catch (err) {
    result = err;
  }
  assert.equal(result?.status, 1);
  assert.match(result.stdout + result.stderr, /home directory/);
});

// The step loop

const recorder = () => {
  const log = [];
  const ui = Object.fromEntries(["start", "stop", "error", "clear"].map((name) => [name, (title) => log.push(title ? `${name} ${title}` : name)]));
  ui.warn = (err, todo) => log.push(`warn ${err.message}: ${todo.map((cmd) => cmd.join(" ")).join("; ")}`);
  return { log, ui };
};
// Fails the steps titled in failing; the others write a file named after their title.
const runner = (failing, ran = []) => async (step) => {
  ran.push(step.title);
  if (failing.includes(step.title)) throw Object.assign(new Error(`${step.title} failed`), step.partial ? { written: step.partial } : {});
  return [`${step.title}.json`];
};

test("execute runs every step and returns what they wrote", async () => {
  const { log, ui } = recorder();
  const result = await execute([{ title: "a", cmd: ["a"] }, { title: "b", cmd: ["b"] }], { run: runner([]), ui });
  assert.deepEqual(result, { written: ["a.json", "b.json"], skipped: [] });
  assert.deepEqual(log, ["start a", "stop a", "start b", "stop b"]);
});

test("execute stops at a required step that fails, keeping what was written", async () => {
  const { log, ui } = recorder();
  const ran = [];
  const steps = [{ title: "a", cmd: ["a"] }, { title: "b", mcp: ["cursor"], partial: ["b-half.json"] }, { title: "c", cmd: ["c"] }];
  const result = await execute(steps, { run: runner(["b"], ran), ui });
  assert.equal(result.error.message, "b failed");
  assert.deepEqual(result.written, ["a.json", "b-half.json"]);
  assert.deepEqual(ran, ["a", "b"]);
  assert.deepEqual(log.slice(-2), ["start b", "error b"]);
});

test("execute goes on past an optional step that fails, skipping the rest of its group", async () => {
  const { log, ui } = recorder();
  const ran = [];
  const steps = [
    { title: "enable", cmd: ["copilot", "mcp", "enable", "honeybadger"], optional: true, group: "copilot" },
    { title: "other", cmd: ["other"] },
    { title: "remove", mcp: ["github-copilot-cli"], remove: true, optional: true, group: "copilot", command: ["copilot", "mcp", "remove", "honeybadger-eu"] },
    { title: "alone", cmd: ["alone"], optional: true },
  ];
  const result = await execute(steps, { run: runner(["enable", "alone"], ran), ui });
  assert.deepEqual(ran, ["enable", "other", "alone"]);
  assert.equal(result.error, undefined);
  assert.deepEqual(result.written, ["other.json"]);
  // The commands for the user to run, add-mcp steps by their CLI equivalent
  assert.deepEqual(result.skipped, [["copilot", "mcp", "enable", "honeybadger"], ["copilot", "mcp", "remove", "honeybadger-eu"], ["alone"]]);
  assert.ok(log.includes("warn enable failed: copilot mcp enable honeybadger; copilot mcp remove honeybadger-eu"));
});

test("execute passes over a failed step with ignoreFailure", async () => {
  const { log, ui } = recorder();
  const steps = [{ title: "remove", cmd: ["amp", "mcp", "remove", "honeybadger"], ignoreFailure: true }, { title: "add", cmd: ["add"] }];
  const result = await execute(steps, { run: runner(["remove"]), ui });
  assert.deepEqual(result, { written: ["add.json"], skipped: [] });
  assert.deepEqual(log, ["start remove", "clear", "start add", "stop add"]);
});

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  test(`execute stops on ${signal}, whatever kind of step was running, and stops its command`, async () => {
    const { ui } = recorder();
    const signals = new EventEmitter();
    const ran = [];
    let stopped = 0;
    const run = async (step) => {
      ran.push(step.title);
      signals.emit(signal);
      throw new Error("killed");
    };
    const steps = [{ title: "a", cmd: ["a"], ignoreFailure: true }, { title: "b", cmd: ["b"] }];
    assert.deepEqual(await execute(steps, { run, ui, signals, stop: () => stopped++ }), { written: [], skipped: [], cancelled: true });
    assert.deepEqual(ran, ["a"]);
    assert.equal(stopped, 1);
    assert.equal(signals.eventNames().length, 0);
  });
}

// In a terminal the spinner reads Ctrl-C as a key and calls process.exit(0)
test("execute stops the running command and exits 130 when the process exits during a step", async () => {
  const { ui } = recorder();
  const signals = new EventEmitter();
  let stopped = 0;
  const run = async () => signals.emit("exit");
  await execute([{ title: "a", cmd: ["a"] }], { run, ui, signals, stop: () => stopped++ });
  assert.equal(stopped, 1);
  assert.equal(signals.exitCode, 130);
  // Afterwards, the wizard's own exit code stands
  const quiet = new EventEmitter();
  await execute([], { ui, signals: quiet });
  quiet.emit("exit");
  assert.equal(quiet.exitCode, undefined);
});

test("progress prints each title once with no terminal, and uses a spinner in one", async () => {
  const log = [];
  const record = (name) => (title) => log.push(title === undefined ? name : `${name} ${title}`);
  const plain = progress({ tty: false, spinner: () => assert.fail("no spinner without a terminal"), log: { step: record("step"), error: record("log.error") } });
  const { ui } = recorder();
  await execute([{ title: "a", cmd: ["a"] }, { title: "b", cmd: ["b"] }], { run: runner(["b"]), ui: { ...ui, ...plain } });
  assert.deepEqual(log, ["step a", "step b", "log.error b"]);

  log.length = 0;
  const spinner = () => Object.fromEntries(["start", "stop", "error", "clear"].map((name) => [name, record(`spin.${name}`)]));
  const tty = progress({ tty: true, spinner, log: {} });
  tty.start("a");
  tty.stop("a");
  tty.start("b");
  tty.clear();
  assert.deepEqual(log, ["spin.start a", "spin.stop a", "spin.start b", "spin.clear"]);
});

test("stopRunning stops a command exec is running", async () => {
  const pending = exec(process.execPath, ["-e", "setTimeout(() => {}, 60000)"]);
  setTimeout(stopRunning, 200);
  const result = await pending;
  assert.equal(result.status === 0, false);
});

test("exec returns a command's output and status without throwing", async () => {
  const ok = await exec(process.execPath, ["-e", "console.log('out'); console.error('err'); process.exit(3)"]);
  assert.deepEqual([ok.status, ok.stdout.trim(), ok.stderr.trim()], [3, "out", "err"]);
  const missing = await exec("hb-wizard-no-such-command", []);
  assert.equal(missing.error.code, "ENOENT");
});

test("exec stops a command that runs past its timeout", async () => {
  const started = Date.now();
  const result = await exec(process.execPath, ["-e", "console.log('partial'); setTimeout(() => {}, 60000)"], { timeout: 2000 });
  assert.ok(Date.now() - started < 5000);
  assert.equal(result.error.code, "ETIMEDOUT");
  assert.match(result.error.message, /didn't finish in 2 seconds\.$/);
  assert.equal(result.stdout.trim(), "partial");
});

test("exec returns when a command exits, though a process it started still holds its output", async () => {
  // Like Codex, which can leave a process running with the wizard's pipes open
  const script = `require("child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 10000)"], { stdio: "inherit", detached: true }).unref();
    console.log("out");`;
  const started = Date.now();
  const result = await exec(process.execPath, ["-e", script]);
  assert.ok(Date.now() - started < 5000);
  assert.deepEqual([result.status, result.stdout.trim(), result.error], [0, "out", undefined]);
});

test("exec doesn't time out a command that exited before its timeout while a process it started holds its output", async () => {
  // Exits at about 1 second, so its timeout (1.5 seconds) passes during the 1-second wait for its output
  const script = `require("child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 10000)"], { stdio: "inherit", detached: true }).unref();
    setTimeout(() => console.log("out"), 1000);`;
  const result = await exec(process.execPath, ["-e", script], { timeout: 1500 });
  assert.deepEqual([result.status, result.stdout.trim(), result.error], [0, "out", undefined]);
});

// On Linux, npx runs its command through dash, which doesn't pass SIGTERM on. "; true" keeps any sh from
// replacing itself with the command.
test("exec with group stops the processes a command started when it times out, even ones that ignore SIGTERM", { skip: process.platform === "win32" }, async () => {
  const dir = tmp();
  const pidFile = join(dir, "pid");
  const inner = `process.on("SIGTERM", () => {}); require("fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setTimeout(() => {}, 10000)`;
  const result = await exec("sh", ["-c", `${JSON.stringify(process.execPath)} -e '${inner}'; true`], { timeout: 1000, group: true });
  assert.equal(result.error?.code, "ETIMEDOUT");
  const pid = Number(readFileSync(pidFile, "utf8"));
  const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
  for (let i = 0; i < 20 && alive(); i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(alive(), false);
});

test("runStep keeps a timed-out command's output in its error", async () => {
  const step = { cmd: [process.execPath, "-e", "console.error('warn'); console.log('progress'); setTimeout(() => {}, 10000)"] };
  await assert.rejects(runStep(step, { timeout: 1000 }), /didn't finish in 1 second\.\nwarn\nprogress$/);
});

test("runStep runs a command in the step's directory and reports its failure with its output", async () => {
  const dir = tmp();
  const script = "require('fs').writeFileSync('ran', process.env.HB_STEP)";
  assert.deepEqual(await runStep({ cmd: [process.execPath, "-e", script], cwd: dir, env: { HB_STEP: "yes" }, writes: ["ran"] }), ["ran"]);
  assert.equal(readFileSync(join(dir, "ran"), "utf8"), "yes");
  await assert.rejects(runStep({ cmd: [process.execPath, "-e", "console.error('nope'); process.exit(1)"] }), /failed:\nnope$/);
  // The skills CLI prints its errors on stdout, and npm can add a notice on stderr
  await assert.rejects(
    runStep({ cmd: [process.execPath, "-e", "console.error('notice'); console.log('real error'); process.exit(1)"] }),
    /failed:\nnotice\nreal error$/,
  );
});

// The whole wizard, with no agent CLIs on PATH

// Without the variables an agent running the tests sets, and a marketplace override. CI is set below.
const withoutAgent = (env) => Object.fromEntries(Object.entries(env)
  .filter(([key]) => !AGENT_SIGNS.includes(key) && key !== "HONEYBADGER_WIZARD_MARKETPLACE"));

const wizard = (args, { home = tmp(), cwd = tmp() } = {}) => {
  const bin = fileURLToPath(new URL("../bin/wizard.js", import.meta.url));
  // PATH keeps git and node's directory out, so no agent's CLI is found
  // Without the variables an agent running the tests sets, so the wizard doesn't take this run for an agent's
  const env = { ...withoutAgent(process.env), HOME: home, USERPROFILE: home, CODEX_HOME: join(home, ".codex"), PATH: tmp(), CI: "1" };
  return execFileSync(process.execPath, [bin, ...args], { cwd, encoding: "utf8", stdio: "pipe", env });
};

test("the wizard doesn't say Honeybadger is installed when steps are left for the user", () => {
  const app = () => {
    const dir = tmp();
    writeFileSync(join(dir, "package.json"), "{}");
    return dir;
  };
  const flags = ["--yes", "--region", "us", "--scope", "global", "--agent", "claude"];
  const cases = [
    [flags, app(), "Almost done. Finish the steps above, then start your agent."],
    [[...flags, "--tools-only"], app(), "Almost done. Finish the steps above.\nStart a new session of your agent to load Honeybadger's tools. To add Honeybadger to this app, ask it to use the honeybadger-get-started skill."],
    [flags, tmp(), "Almost done. Finish the steps above. Then, to add Honeybadger to an app, run the wizard again from the app's directory."],
  ];
  for (const [args, cwd, outro] of cases) {
    const out = wizard(args, { cwd });
    assert.match(out, /claude plugin install/);
    assert.ok(out.includes(outro), outro);
    assert.doesNotMatch(out, /Honeybadger is installed/);
  }
});
