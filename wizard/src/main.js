import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import * as p from "@clack/prompts";
import spawn from "cross-spawn";
import {
  AGENTS,
  PROMPT,
  SKILLS_CLI,
  SKILLS_CLI_NODE,
  findAgent,
  piSource,
  plan,
  usesSharedFolder,
} from "./agents.js";
import { banner, colorSupport } from "./banner.js";
import {
  addMcpServer,
  ampHasServer,
  commandEnv,
  copilotDisablesHoneybadger,
  findBin,
  homePath,
  honeybadgerSkillsIn,
  isCI,
  looksLikeProject,
  mcpServerNames,
  nodeAtLeast,
  parseCodexPlugins,
  parseCopilotPlugins,
  parseMarketplaces,
  parseClaudePlugins,
  parsePiPackages,
  projectPaths,
  removeMcpServer,
  repoRoot,
  shellQuote,
} from "./install.js";

const IDS = AGENTS.map((agent) => agent.id).join(", ");

const HELP = `Set up Honeybadger with your coding agent.

Installs the Honeybadger skills and MCP server for your coding agents, then
starts one to add Honeybadger to the app in this directory.

Usage: npx @honeybadger-io/wizard [options]

Options:
  --agent <id>       Agent to set up; repeat for more than one (default: ask)
                     ${IDS}
  --region <us|eu>   Your Honeybadger account's region (default: ask; us with --yes)
  --scope <global|project>
                     Set up for all your projects, or just this one
                     (default: ask; global with --yes)
  --no-launch        Install only; don't start an agent
  --dry-run          Print what would run, change nothing
  -y, --yes          Don't ask anything: skip the checks for uncommitted changes
                     and an app directory and the install confirmation, set up
                     the --agent agents (default: every agent on your PATH), and
                     start the first one
  -h, --help         Show this help
`;

const MANUAL = `Install a supported agent's CLI and run this again, or set up your
agent by hand: https://github.com/honeybadger-io/skills#install`;

export async function main(argv) {
  try {
    return await wizard(argv);
  } catch (err) {
    if (!(err instanceof NoTerminal)) throw err;
    p.log.error("No terminal to ask in. Pass --yes, plus --region eu for an EU account.");
    return stop("Setup cancelled.", 1);
  }
}

async function wizard(argv) {
  let args;
  try {
    ({ values: args } = parseArgs({
      args: argv,
      options: {
        agent: { type: "string", multiple: true },
        region: { type: "string" },
        scope: { type: "string" },
        "no-launch": { type: "boolean" },
        "dry-run": { type: "boolean" },
        yes: { type: "boolean", short: "y" },
        help: { type: "boolean", short: "h" },
      },
    }));
  } catch (err) {
    console.error(`${err.message}\n\n${HELP}`);
    return 1;
  }
  if (args.help) {
    console.log(HELP);
    return 0;
  }
  const requested = (args.agent ?? []).flatMap((value) => value.split(","));
  const unknown = requested.find((id) => !findAgent(id));
  if (unknown) {
    console.error(`Unknown agent "${unknown}". Use one of: ${IDS}.`);
    return 1;
  }
  if (args.region && !["us", "eu"].includes(args.region)) {
    console.error(`Unknown region "${args.region}". Use us or eu.`);
    return 1;
  }
  if (args.scope && !["global", "project"].includes(args.scope)) {
    console.error(`Unknown scope "${args.scope}". Use global or project.`);
    return 1;
  }
  const dryRun = args["dry-run"];
  const yes = args.yes;

  if (process.stdout.isTTY) {
    const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    const details = [
      ["release", `honeybadger wizard v${version}`],
      ["supplied by", "honeybadger.io"],
      ["agents", AGENTS.filter((agent) => agent.id !== "other").map((agent) => agent.name).join(", ")],
    ];
    process.stdout.write(`\n${banner({ columns: process.stdout.columns, color: colorSupport(), details })}\n`);
  }
  p.intro("Honeybadger setup");

  const region =
    args.region ??
    (yes
      ? "us"
      : await ask(() =>
          p.select({
            message: "Which Honeybadger region is your account in?",
            options: [
              { value: "us", label: "US", hint: "app.honeybadger.io" },
              { value: "eu", label: "EU", hint: "eu-app.honeybadger.io" },
            ],
            initialValue: "us",
          }),
        ));
  if (region === undefined) return stop();

  const root = repoRoot(process.cwd());
  const scope =
    args.scope ??
    (yes
      ? "global"
      : await ask(() =>
          p.select({
            message: "Set up Honeybadger for all your projects, or just this one?",
            options: [
              { value: "global", label: "All projects", hint: "your user config" },
              { value: "project", label: "This project only", hint: homePath(root) },
            ],
            initialValue: "global",
          }),
        ));
  if (scope === undefined) return stop();
  const project = scope === "project";
  // A home directory that is a git repo (dotfiles) would make project scope write the user config.
  if (project && samePath(root, homedir())) {
    p.log.error("This project's root is your home directory, so a project setup would change your user config.");
    return stop("Run the wizard in your app's own git repository, or set up all projects with --scope global.", 1);
  }
  // In project scope everything happens at the repo root, wherever the wizard was started.
  const away = project && root !== process.cwd() ? root : undefined;

  if (!looksLikeProject(project ? root : process.cwd()) && !yes) {
    p.log.warn("This doesn't look like an app directory.");
    const go = await ask(() =>
      p.confirm({ message: "Set up Honeybadger here anyway?", initialValue: false }),
    );
    if (!go) return stop("Run the wizard again from your app's directory.");
  }

  const changes = uncommittedChanges();
  if (changes.length > 0 && !yes) {
    const shown = changes.slice(0, 10).join("\n");
    const more = changes.length > 10 ? `\n...and ${changes.length - 10} more` : "";
    p.log.warn(
      `You have uncommitted changes. Your agent will edit files here, so commit or stash them first to review its changes on their own.\n${shown}${more}`,
    );
    const go = await ask(() => p.confirm({ message: "Continue anyway?", initialValue: false }));
    if (!go) return stop("Commit or stash your changes, then run the wizard again.");
  }

  // Pick the agents. Ones with their CLI on PATH start checked; the others
  // still work, they just can't be started for you.
  const all = AGENTS.map((agent) => ({ ...agent, bin: findBin(agent.bins) }));
  const installed = all.filter((agent) => agent.bin);
  let agents;
  if (requested.length > 0) {
    agents = all.filter((agent) => requested.includes(agent.id));
  } else if (yes) {
    if (installed.length === 0) {
      p.log.error(`Couldn't find a supported agent's CLI on your PATH. Pass --agent to pick one.`);
      return stop(MANUAL, 1);
    }
    agents = installed;
    p.log.info(`Setting up ${agents.map((a) => a.name).join(", ")}.`);
  } else {
    const ids = await ask(() =>
      p.multiselect({
        message: "Which agents should get Honeybadger?",
        options: all.map((a) => ({
          value: a.id,
          label: a.name,
          hint: (project ? a.hint?.replace("~/.agents/skills", ".agents/skills") : a.hint) ??
            (a.bin ? undefined : a.plugin && !project ? "not found on PATH: uses ~/.agents/skills" : "not found on PATH"),
        })),
        initialValues: installed.map((a) => a.id),
        required: true,
      }),
    );
    if (ids === undefined) return stop();
    agents = all.filter((a) => ids.includes(a.id));
  }

  // Show what will change, then install.
  const spin = p.spinner();
  spin.start("Checking your agents");
  const state = await findState(all, agents, scope, root);
  spin.clear();
  const steps = plan(agents, region, { scope, root, cwd: process.cwd(), state });
  const skills = steps.find((step) => step.cmd?.includes(SKILLS_CLI));
  if (skills && !nodeAtLeast(SKILLS_CLI_NODE)) {
    p.log.error(
      `Installing the skills into ${project ? skills.writes[0] : "~/.agents/skills"} needs Node ${SKILLS_CLI_NODE} or later; this is Node ${process.versions.node}.`,
    );
    return stop("Upgrade Node and run the wizard again.", 1);
  }
  const claude = agents.find((agent) => agent.id === "claude" && agent.bin);
  // In project scope, Claude Code's server comes from .mcp.json, unless the wizard couldn't write it.
  const claudeServer = project ? steps.some((step) => step.mcp?.includes("claude-code")) : claude;
  if (away) p.log.info(`Setting up the project at ${homePath(away)}.`);
  for (const step of steps.filter((step) => step.info)) p.log.info(step.info);
  // Steps for the user: commands to run, or MCP config to add
  const manual = steps.filter((step) => step.manual || step.snippet);
  const auto = steps.filter((step) => step.cmd || step.mcp);
  if (auto.length > 0) {
    p.note(auto.map((step) => `${step.title}\n${describe(step)}`).join("\n\n"), project ? "Installation summary for this project" : "Installation summary");
    if (!dryRun && !yes) {
      const go = await ask(() => p.confirm({ message: "Proceed with installation?" }));
      if (!go) return stop();
    }
  }
  const failed = new Set();
  const written = [];
  for (const [i, step] of (dryRun ? [] : auto).entries()) {
    if (step.group && failed.has(step.group)) continue;
    const spin = p.spinner();
    spin.start(step.title);
    try {
      written.push(...run(step));
      spin.stop(step.title);
    } catch (err) {
      if (step.ignoreFailure) {
        spin.clear();
        continue;
      }
      spin.error(step.title);
      if (step.optional) {
        // The rest of its group depends on it
        const skipped = step.group ? auto.slice(i + 1).filter((later) => later.group === step.group) : [];
        if (step.group) failed.add(step.group);
        // add-mcp steps carry the CLI command that does the same, for the user to run
        const todo = [step, ...skipped].map((later) => later.cmd ?? later.command).filter(Boolean);
        p.log.warn(
          [`${err.message}`, "The wizard went on without this step. Run these yourself:", ...todo.map((cmd) => `  $ ${cmd.map(quote).join(" ")}`)]
            .join("\n"),
        );
        continue;
      }
      p.log.error(err.message);
      if (err.written) written.push(...err.written);
      if (project) showWritten(root, written);
      return stop("Setup didn't finish. Fix the error above and run the wizard again.", 1);
    }
  }
  if (project) showWritten(root, written);
  for (const step of manual) {
    if (step.snippet && step.note) {
      p.note(`${step.note}\n${step.snippet}`, step.title);
    } else if (step.snippet) {
      p.note(
        `URL: ${step.url}\nTransport: HTTP\n\nMost agents take it in this format:\n${step.snippet}\n\n` +
          "If yours uses another format or location, its docs say how to add an HTTP MCP server.",
        step.title,
      );
    } else {
      // && so a failed command stops the rest when they're pasted together
      p.note(step.manual.map((cmd) => cmd.map(quote).join(" ")).join(" &&\n"), `${step.title} by running`);
    }
  }
  if (claude && claudeServer && !dryRun) {
    p.log.info(`If Claude Code is already open, restart it to load ${project ? "the project's" : "the plugin's"} MCP server.`);
  }

  if (dryRun) {
    showPrompt(agents, away);
    p.outro("Dry run: nothing was changed.");
    return 0;
  }

  // Start an agent, or say how to.
  const agent = await pickLaunch(agents, { skip: args["no-launch"], yes });
  if (!agent) {
    showPrompt(agents, away);
    p.outro("Honeybadger is installed.");
    return 0;
  }
  p.outro(`Starting ${agent.name}. When it asks, log in to Honeybadger in your browser.`);
  const result = spawn.sync(agent.bin, agent.launch(PROMPT), { stdio: "inherit", cwd: project ? root : undefined });
  return result.status ?? 1;
}

/** Returns the agent to start, or undefined to print the prompt instead. */
async function pickLaunch(agents, { skip, yes }) {
  const launchable = agents.filter((agent) => agent.bin && agent.launch);
  if (skip || launchable.length === 0 || !process.stdin.isTTY) return undefined;
  // With --yes nobody may be watching: in CI, starting an interactive agent would hang the job
  if (yes) return isCI() ? undefined : launchable[0];
  if (launchable.length === 1) {
    const go = await ask(() =>
      p.confirm({ message: `Start ${launchable[0].name} to add Honeybadger to this app?` }),
    );
    return go ? launchable[0] : undefined;
  }
  const id = await ask(() =>
    p.select({
      message: "Start an agent to add Honeybadger to this app?",
      options: [
        ...launchable.map((a) => ({ value: a.id, label: `Start ${a.name}` })),
        { value: "none", label: "No, I'll start one myself" },
      ],
    }),
  );
  return launchable.find((a) => a.id === id);
}

/** How to start an agent. dir is where, if not the current directory. */
function showPrompt(agents, dir) {
  const [agent] = agents;
  if (agents.length === 1 && agent.bin && agent.launch) {
    const cd = dir ? `cd ${quote(dir)} && ` : "";
    p.note(`${cd}${agent.bin} ${agent.launch(PROMPT).map(quote).join(" ")}`, "Start your agent with");
  } else {
    const names = list(agents, "disjunction");
    p.note(PROMPT, `Start ${names} in ${dir ? homePath(dir) : "this directory"} and ask`);
  }
}

/** The repo files a project run wrote, if any. */
function showWritten(root, written) {
  if (written.length === 0) return;
  p.note(`${projectPaths(root, written).join("\n")}\n\nCommit these files if you want to share this setup with your team.`, "Files written");
}

class NoTerminal extends Error {}

/** Runs a prompt; returns undefined if the user cancels (Ctrl-C). */
async function ask(prompt) {
  if (!process.stdin.isTTY) throw new NoTerminal();
  const answer = await prompt();
  return p.isCancel(answer) ? undefined : answer;
}

function stop(message = "Setup cancelled.", code = 0) {
  p.cancel(message);
  return code;
}

/** `git status --porcelain` lines, or none outside a git repo. */
function uncommittedChanges() {
  const result = spawn.sync("git", ["status", "--porcelain"], { encoding: "utf8" });
  if (result.status !== 0) return [];
  return result.stdout.split("\n").filter(Boolean);
}

function samePath(a, b) {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return false;
  }
}

function list(agents, type = "conjunction") {
  return new Intl.ListFormat("en", { type }).format(agents.map((a) => a.listName ?? a.name));
}


/**
 * What plan() needs to know about the agents' current setup. Only reads: it
 * runs in --dry-run too.
 */
async function findState(all, agents, scope, root) {
  const picked = (id) => agents.some((agent) => agent.id === id && agent.bin);
  if (scope === "project") {
    // Global setup, only for the notes about skills loading twice
    const state = {
      plugins: {},
      sharedSkills: honeybadgerSkillsIn([join(homedir(), ".agents", "skills")]),
      projectFiles: {
        githubMcp: existsSync(join(root, ".github", "mcp.json")),
        mcpJson: existsSync(join(root, ".mcp.json")),
        ampServer: ampHasServer(root),
      },
    };
    if (picked("codex")) state.plugins.codex = findPlugin("codex");
    if (picked("copilot")) state.plugins.copilot = findPlugin("copilot");
    if (agents.some((agent) => agent.id === "copilot")) state.copilotDisabled = copilotDisablesHoneybadger();
    if (picked("claude")) state.plugins.claude = findPlugin("claude");
    return state;
  }
  const state = {
    marketplaces: {},
    plugins: {},
    sharedSkills: honeybadgerSkillsIn([join(homedir(), ".agents", "skills")]),
    servers: await mcpServerNames(["codex", "github-copilot-cli"]),
    copilotDisabled: copilotDisablesHoneybadger(),
  };
  if (picked("claude")) state.marketplaces.claude = marketplaces("claude");
  if (usesSharedFolder(agents, state)) {
    // Any plugin agent on PATH, picked or not: its plugin would load the skills twice.
    for (const agent of all.filter((agent) => agent.plugin && agent.bin)) {
      state.plugins[agent.id] = findPlugin(agent.id);
    }
  } else {
    for (const id of ["codex", "copilot"]) if (picked(id)) state.marketplaces[id] = marketplaces(id);
  }
  return state;
}

/** Names of a CLI's plugin marketplaces, or undefined if it can't list them. */
function marketplaces(bin) {
  const stdout = output(bin, ["plugin", "marketplace", "list", "--json"]);
  return (stdout !== undefined && parseMarketplaces(stdout)) || undefined;
}

/** { installed: true or false, sources? }, or installed: null if the agent's CLI can't say. */
function findPlugin(id) {
  const [args, parse] = {
    claude: [["plugin", "list", "--json"], parseClaudePlugins],
    codex: [["plugin", "list", "--json"], parseCodexPlugins],
    copilot: [["plugin", "list", "--json"], parseCopilotPlugins],
    pi: [["list"], (stdout) => parsePiPackages(stdout, piSource())],
  }[id];
  const stdout = output(id, args);
  return (stdout !== undefined && parse(stdout)) || { installed: null };
}

/** A command's stdout, or undefined if it fails. */
function output(bin, args) {
  const result = spawn.sync(bin, args, { encoding: "utf8" });
  return result.status === 0 ? result.stdout : undefined;
}

/** Runs a step. Returns the paths it wrote, if it says. */
function run(step) {
  if (step.cmd) {
    const [bin, ...rest] = step.cmd;
    const result = spawn.sync(bin, rest, { encoding: "utf8", env: commandEnv(bin, step.env), cwd: step.cwd });
    if (result.error) throw result.error;
    if (result.status !== 0) {
      const output = (result.stderr || result.stdout || "").trim();
      throw new Error(`\`${step.cmd.join(" ")}\` failed${output ? `:\n${output}` : "."}`);
    }
    return step.writes ?? [];
  } else if (step.mcp && step.remove) {
    removeMcpServer(step.mcp, step.name, { local: step.local, cwd: step.cwd });
  } else if (step.mcp) {
    return addMcpServer(step.mcp, step.name, step.url, { local: step.local, cwd: step.cwd });
  }
  return [];
}

function describe(step) {
  if (step.cmd) {
    const cmd = `  $ ${step.cmd.map(quote).join(" ")}`;
    return step.ignoreFailure ? `${cmd}  (if present)` : cmd;
  }
  if (step.remove) return `  add-mcp: remove ${step.name} from ${step.mcp.join(", ")}`;
  return `  add-mcp: ${step.name} = ${step.url} for ${step.mcp.join(", ")}`;
}

const quote = (arg) => shellQuote(arg);
