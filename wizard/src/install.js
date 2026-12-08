import { accessSync, constants, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, isAbsolute, join, relative, resolve } from "node:path";
import spawn from "cross-spawn";
import { ParseErrorCode, applyEdits, modify, parse as parseJsonc } from "jsonc-parser";
import { listInstalledServers, removeServer, upsertServer } from "add-mcp";
import { MARKETPLACE, PLUGIN, REPO } from "./agents.js";

/**
 * Adds the MCP server to each add-mcp agent, replacing one with the same name.
 * With local, writes each agent's project config under cwd. Returns the paths written.
 */
export function addMcpServer(agents, name, url, { local = false, cwd } = {}) {
  const written = [];
  for (const agent of agents) {
    const result = agent === "antigravity"
      ? upsertAntigravityServer(antigravityConfig({ local, cwd }), name, url)
      : upsertServer(agent, name, { type: "http", url }, { local, cwd });
    if (!result.success) {
      // The paths already written, so the wizard can still list them
      throw Object.assign(new Error(`Couldn't update ${result.path}: ${result.error}`), { written });
    }
    written.push(result.path);
  }
  return written;
}

/** Antigravity CLI's MCP config: the project's .agents/mcp_config.json with local, else the global one. */
export function antigravityConfig({ local = false, cwd } = {}) {
  return local ? join(cwd, ".agents", "mcp_config.json") : join(homedir(), ".gemini", "config", "mcp_config.json");
}

/**
 * Adds or replaces a remote server in an Antigravity CLI mcp_config.json. The wizard writes these itself:
 * add-mcp has no project config for Antigravity, and writes the key agy calls legacy, serverUrl, instead of url.
 * The file may have comments and trailing commas, which the edit keeps, though adding a server can reformat
 * the mcpServers object around it. An existing entry is replaced whole, as add-mcp does.
 */
function upsertAntigravityServer(path, name, url) {
  try {
    const raw = existsSync(path) ? readFileSync(path, "utf8") : "";
    const bom = raw.startsWith("﻿") ? "﻿" : "";
    let text = raw.slice(bom.length);
    const eol = text.includes("\r\n") ? "\r\n" : "\n";
    const errors = [];
    const config = parseJsonc(text, errors, { allowTrailingComma: true });
    // A file with nothing but whitespace or comments has no value: start an object after it.
    if (config === undefined && errors.length === 1 && errors[0].error === ParseErrorCode.ValueExpected) {
      text = `${text}${text && !text.endsWith("\n") ? eol : ""}{}`;
      errors.length = 0;
    }
    const parsed = config ?? {};
    const servers = parsed.mcpServers;
    if (errors.length > 0 || !isObject(parsed) || (servers !== undefined && !isObject(servers))) {
      return { success: false, path, error: "it isn't a JSON object with an mcpServers object" };
    }
    const edits = modify(text, ["mcpServers", name], { url }, {
      formattingOptions: { insertSpaces: true, tabSize: 2, eol },
    });
    const updated = applyEdits(text, edits);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bom + (updated.endsWith("\n") ? updated : `${updated}${eol}`));
    return { success: true, path };
  } catch (err) {
    return { success: false, path, error: err.message };
  }
}

const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

/** Removes the MCP server from each add-mcp agent's config, if it's there. */
export function removeMcpServer(agents, name, { local = false, cwd } = {}) {
  for (const agent of agents) {
    const result = removeServer(agent, name, { local, cwd });
    if (!result.success) {
      throw new Error(`Couldn't update ${result.path}: ${result.error}`);
    }
  }
}

/** MCP server names in each add-mcp agent's config (global, or the project's with local). An agent whose config can't be read is left out. */
export async function mcpServerNames(agents, { local = false, cwd } = {}) {
  const found = await listInstalledServers({ global: !local, cwd, agents });
  return Object.fromEntries(
    found.filter((entry) => !entry.error).map((entry) => [entry.agentType, entry.servers.map((s) => s.serverName)]),
  );
}

/**
 * Each MCP agent's config file and the server names in it, as { [agent]: { path, servers } }, for the plan.
 * Global, or the project's under cwd with local. servers is undefined if the file can't be read.
 */
export async function mcpConfigFiles(agents, { local = false, cwd } = {}) {
  const ours = agents.filter((agent) => agent !== "antigravity");
  const found = ours.length > 0 ? await listInstalledServers({ global: !local, cwd, agents: ours }) : [];
  const files = Object.fromEntries(found.map((entry) => [entry.agentType, {
    path: entry.configPath,
    servers: entry.error ? undefined : entry.servers.map((server) => server.serverName),
  }]));
  if (agents.includes("antigravity")) {
    const path = antigravityConfig({ local, cwd });
    let servers = [];
    try {
      servers = Object.keys(parseJsonc(readFileSync(path, "utf8"), [], { allowTrailingComma: true })?.mcpServers ?? {});
    } catch (err) {
      if (err.code !== "ENOENT") servers = undefined;
    }
    files.antigravity = { path, servers };
  }
  return files;
}

/**
 * Names of the honeybadger-* skills in dirs. Uses the folder names, so it finds
 * skills from the skills CLI, a manual copy and symlinks, even broken ones.
 */
export function honeybadgerSkillsIn(dirs) {
  return dirs.flatMap((dir) => {
    try {
      return readdirSync(dir).filter((name) => name.startsWith("honeybadger-"));
    } catch {
      return [];
    }
  });
}

/** Whether Copilot turns off MCP servers named honeybadger: true, false, or null if unknown. */
export function copilotDisablesHoneybadger(env = process.env) {
  const file = join(env.COPILOT_HOME || join(homedir(), ".copilot"), "settings.json");
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (err) {
    return err.code === "ENOENT" ? false : null;
  }
  try {
    const disabled = JSON.parse(text).disabledMcpServers ?? [];
    return Array.isArray(disabled) ? disabled.includes("honeybadger") : null;
  } catch {
    return null;
  }
}

/** Whether Codex's global config.toml has comments. A # inside a string counts too: the wizard only warns. */
export function codexConfigHasComments(env = process.env) {
  try {
    return readFileSync(join(env.CODEX_HOME || join(homedir(), ".codex"), "config.toml"), "utf8").includes("#");
  } catch {
    return false;
  }
}

// Parsers for each CLI's list output. Each returns null when the output isn't what's expected.

/** Marketplace names from `claude|codex|copilot plugin marketplace list --json`. */
export function parseMarketplaces(stdout) {
  try {
    const json = JSON.parse(stdout);
    const list = Array.isArray(json) ? json : json.marketplaces;
    return Array.isArray(list) ? list.map((marketplace) => marketplace.name) : null;
  } catch {
    return null;
  }
}

/** Whether `claude plugin list --json` shows the Honeybadger plugin installed for the user and turned on. */
export function parseClaudePlugins(stdout) {
  try {
    const plugins = JSON.parse(stdout);
    if (!Array.isArray(plugins)) return null;
    return { installed: plugins.some((plugin) => plugin.id === PLUGIN && plugin.scope === "user" && plugin.enabled) };
  } catch {
    return null;
  }
}

/** Whether `codex plugin list --json` shows the Honeybadger plugin installed. */
export function parseCodexPlugins(stdout) {
  try {
    const { installed } = JSON.parse(stdout);
    if (!Array.isArray(installed)) return null;
    return { installed: installed.some((plugin) => plugin.pluginId === PLUGIN && plugin.installed) };
  } catch {
    return null;
  }
}

/** Whether `copilot plugin list --json` shows the Honeybadger plugin. An uninstalled local plugin stays listed, turned off. */
export function parseCopilotPlugins(stdout) {
  try {
    const plugins = JSON.parse(stdout);
    if (!Array.isArray(plugins)) return null;
    return {
      installed: plugins.some((plugin) => plugin.name === "honeybadger" && plugin.marketplace === MARKETPLACE && plugin.enabled),
    };
  } catch {
    return null;
  }
}

// This repo on GitHub in any spelling Pi accepts (https://, git:, .git, @ref), and nothing else.
const REPO_SOURCE = new RegExp(`^(?:(?:git|https?)[:+/]*)?(?:git@)?github\\.com[/:]${REPO}(?:\\.git)?(?:@\\S+)?/?$`);
const isRepo = (source) => REPO_SOURCE.test(source);

/**
 * The Honeybadger package sources in `pi list`, which has no JSON output. Only
 * the "User packages" section counts: the wizard installs globally. A local
 * package is listed by its source, then on the next line its resolved path.
 */
export function parsePiPackages(stdout, source) {
  const lines = stdout.split("\n");
  if (lines.some((line) => line.startsWith("No packages installed"))) return { installed: false, sources: [] };
  const start = lines.findIndex((line) => line.trim() === "User packages:");
  if (start === -1) return lines.some((line) => /^\S.*packages:$/.test(line.trim())) ? { installed: false, sources: [] } : null;
  const sources = [];
  for (let i = start + 1; i < lines.length && /^\s/.test(lines[i]); i++) {
    const match = lines[i].match(/^ {2}(\S.*)$/);
    if (!match) continue;
    const listed = match[1].trim();
    const path = lines[i + 1]?.match(/^ {4}(\S.*)$/)?.[1].trim();
    const ours = isRepo(listed) || (path && resolve(path) === resolve(source)) || listed === source;
    // pi remove resolves a relative path from the current directory, not from where Pi stored it. Below a Git
    // package, the path is Pi's clone, which pi remove would treat as a different, local source.
    if (ours) sources.push(isRepo(listed) || !path ? listed : resolve(path));
  }
  return { installed: sources.length > 0, sources };
}

// Settings that stop each CLI's own update checks and telemetry, which the wizard's commands don't need.
// Claude Code otherwise contacts api.anthropic.com on each run. npm's update notice also hides the skills CLI's
// error on a failed install. A value already in the environment wins.
const QUIET_ENV = {
  claude: { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" },
  npx: { npm_config_update_notifier: "false" },
};

/**
 * The environment for a command the wizard runs: QUIET_ENV for its CLI, then base, then extra.
 *
 * Started through npx, the wizard inherits npx's settings for its own package
 * (npm_config_package, npm_config_call); an npx it runs would read them and run the wizard's package instead.
 */
export function commandEnv(bin, extra = {}, base = process.env) {
  // npm reads npm_config_* in any case, so a value set as NPM_CONFIG_* also wins
  const set = new Set(Object.keys({ ...base, ...extra }).map((key) => key.toLowerCase()));
  const quiet = Object.entries(QUIET_ENV[bin] ?? {}).filter(([key]) => !set.has(key.toLowerCase()));
  const env = { ...Object.fromEntries(quiet), ...base, ...extra };
  if (bin === "npx") {
    // npm reads npm_config_* in any case
    for (const key of Object.keys(env)) {
      if (["npm_config_package", "npm_config_call"].includes(key.toLowerCase())) delete env[key];
    }
  }
  return env;
}

/** Returns the first of bins found on PATH, or undefined. */
export function findBin(bins, path = process.env.PATH ?? "") {
  const exts =
    process.platform === "win32"
      ? (process.env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";")
      : [""];
  for (const bin of bins) {
    for (const dir of path.split(delimiter).filter(Boolean)) {
      for (const ext of exts) {
        try {
          accessSync(join(dir, bin + ext), constants.X_OK);
          return bin;
        } catch {
          // keep looking
        }
      }
    }
  }
  return undefined;
}

/** True when running in CI. Some CI systems give jobs a terminal, so a TTY check alone isn't enough. */
export function isCI(env = process.env) {
  return Boolean(env.CI) && env.CI !== "false" && env.CI !== "0";
}

/** Whether the project's Amp settings have a honeybadger MCP server. False if they can't be read. */
export function ampHasServer(root) {
  try {
    const servers = JSON.parse(readFileSync(join(root, ".amp", "settings.json"), "utf8"))["amp.mcpServers"];
    return Boolean(servers && Object.hasOwn(servers, "honeybadger"));
  } catch {
    return false;
  }
}

/** How long the wizard waits for git. A slow filesystem monitor can hold git up. */
export const GIT_TIMEOUT = 15_000;

/**
 * The git repo containing cwd, from one git command: { root, git }, where root is the repo's root (cwd outside
 * one) and git is whether there is a repo. Undefined if git takes longer than timeout.
 */
export function findRepo(cwd, timeout = GIT_TIMEOUT) {
  const result = spawn.sync("git", ["rev-parse", "--show-toplevel"], { cwd, encoding: "utf8", timeout, killSignal: "SIGKILL" });
  // A status of 0 with a timeout: git answered, but a process it left running held its output open
  if (result.status !== 0 && result.error?.code === "ETIMEDOUT") return undefined;
  const root = result.status === 0 ? result.stdout.trim() : "";
  // resolve() turns git's C:/ paths into the platform's own form
  return root ? { root: resolve(root), git: true } : { root: cwd, git: false };
}

/** The root of the git repo containing cwd, cwd outside one, or undefined if git takes longer than timeout. */
export function repoRoot(cwd, timeout = GIT_TIMEOUT) {
  return findRepo(cwd, timeout)?.root;
}

/** path with the home directory shown as ~. */
export function homePath(path, home = homedir()) {
  const rel = relative(home, path);
  if (rel === "") return "~";
  return rel.startsWith("..") || isAbsolute(rel) ? path : join("~", rel);
}

/**
 * arg as the shell reads it literally: single quotes on macOS and Linux, so a
 * path with $ or spaces stays as it is. Windows shells don't take single quotes.
 */
export function shellQuote(arg, platform = process.platform) {
  if (/^[\w@%+=:,./-]+$/.test(arg)) return arg;
  if (platform === "win32") return `"${arg.replaceAll('"', '\\"')}"`;
  return `'${arg.replaceAll("'", "'\\''")}'`;
}

/** paths (relative to root, or absolute) relative to root, without duplicates, in order. */
export function projectPaths(root, paths) {
  return [...new Set(paths.map((path) => relative(root, resolve(root, path))))];
}

/**
 * The .amp-write-meta files next to the Amp settings files in written, relative to root. Amp writes one with
 * each change to its settings: a hash and a time, for this machine only.
 */
export function ampWriteMeta(root, written) {
  return projectPaths(root, written)
    .filter((path) => path === join(".amp", "settings.json"))
    .map((path) => `${path}.amp-write-meta`)
    .filter((path) => existsSync(join(root, path)));
}

// Files that mark an app, from the platforms the honeybadger-get-started skill detects. A bare .git isn't one:
// dotfiles and notes are git repos too.
const APP_FILES = [
  "Gemfile", "config.ru", "package.json", "composer.json", "wp-config.php", "requirements.txt", "pyproject.toml",
  "Pipfile", "uv.lock", "setup.py", "mix.exs", "go.mod", "Cargo.toml", "pom.xml", "build.gradle", "build.gradle.kts",
  "Package.swift", "Podfile", "shard.yml", "deps.edn", "project.clj",
];
const APP_EXTENSIONS = [".gemspec", ".csproj", ".fsproj", ".sln", ".xcodeproj", ".xcworkspace"];

/** True if any of dirs looks like an app: it has a dependency manifest or project file. */
export function looksLikeApp(...dirs) {
  return dirs.some((dir) => {
    if (APP_FILES.some((file) => existsSync(join(dir, file)))) return true;
    try {
      return readdirSync(dir).some((name) => APP_EXTENSIONS.some((ext) => name.endsWith(ext)));
    } catch {
      return false;
    }
  });
}
