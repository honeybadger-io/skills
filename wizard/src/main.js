import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import * as p from "@clack/prompts";
import spawn from "cross-spawn";
import {
  AGENTS,
  MARKETPLACE,
  prompt,
  findAgent,
  piSource,
  plan,
  usesSharedFolder,
} from "./agents.js";
import { detectAgent, missingFlags, missingFlagsMessage, nextSteps } from "./agent-run.js";
import { banner, colorSupport } from "./banner.js";
import { exec, execute } from "./execute.js";
import { progress } from "./progress.js";
import {
  ampHasServer,
  ampWriteMeta,
  GIT_TIMEOUT,
  codexConfigHasComments,
  commandEnv,
  copilotDisablesHoneybadger,
  findBin,
  homePath,
  honeybadgerSkillsIn,
  isCI,
  looksLikeProject,
  mcpServerNames,
  parseCodexPlugins,
  parseCopilotPlugins,
  parseMarketplaces,
  parseClaudePlugins,
  parsePiPackages,
  projectPaths,
  repoRoot,
  shellQuote,
} from "./install.js";

const IDS = AGENTS.map((agent) => agent.id).join(", ");
// Wrapped to fit 80 columns under the --agent option
const WRAPPED_IDS = IDS.replace(/(.{1,60})(, |$)/g, (_, line, sep) => `${line}${sep.trim()}\n`)
  .trimEnd().replaceAll("\n", `\n${" ".repeat(21)}`);

const HELP = `Set up Honeybadger with your coding agent.

Installs the Honeybadger skills and MCP server for your coding agents, then
starts one to add Honeybadger to the app in this directory.

Usage: npx @honeybadger-io/wizard@latest [options]

Options:
  --agent <id>       Agent to set up; repeat for more than one (default: ask)
                     ${WRAPPED_IDS}
  --region <us|eu>   Your Honeybadger account's region (default: ask; required
                     with --yes or without a terminal)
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
    console.error(missingFlagsMessage(["region", "yes"], { ids: AGENTS.map((agent) => agent.id) }));
    return 2;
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
  // A coding agent, or a script, can't answer questions: it gets every answer as a flag, or an error naming them.
  const tty = Boolean(process.stdin.isTTY);
  const runner = detectAgent(process.env, tty);
  const missing = missingFlags({ ...args, agents: requested, dryRun }, { agent: runner, tty });
  if (missing.length > 0) {
    const names = Object.fromEntries(AGENTS.map((agent) => [agent.id, agent.name]));
    console.error(missingFlagsMessage(missing, { agent: runner, tty, ids: AGENTS.map((agent) => agent.id), names }));
    return 2;
  }
  // False when nobody can answer: an agent's dry run gets here without --yes, and only warns.
  const asking = tty && !runner;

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
    (await ask(() =>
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
  if (root === undefined) {
    p.log.error(`git didn't find this project's root in ${GIT_TIMEOUT / 1000} seconds.`);
    return stop("Setup cancelled.", 1);
  }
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
    const go = !asking || await ask(() =>
      p.confirm({ message: "Set up Honeybadger here anyway?", initialValue: false }),
    );
    if (!go) return stop("Run the wizard again from your app's directory.");
  }

  const changes = uncommittedChanges();
  if (changes === null && !yes) {
    p.log.warn(`git didn't say whether you have uncommitted changes in ${GIT_TIMEOUT / 1000} seconds. Your agent will edit files here.`);
    const go = !asking || await ask(() => p.confirm({ message: "Continue anyway?", initialValue: false }));
    if (!go) return stop("Commit or stash any changes, then run the wizard again.");
  } else if (changes?.length > 0 && !yes) {
    const shown = changes.slice(0, 10).join("\n");
    const more = changes.length > 10 ? `\n...and ${changes.length - 10} more` : "";
    p.log.warn(
      `You have uncommitted changes. Your agent will edit files here, so commit or stash them first to review its changes on their own.\n${shown}${more}`,
    );
    const go = !asking || await ask(() => p.confirm({ message: "Continue anyway?", initialValue: false }));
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
  const checking = progress();
  checking.start("Checking your agents");
  const state = await findState(all, agents, scope, root);
  checking.clear();
  const steps = plan(agents, region, { scope, root, cwd: process.cwd(), state });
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
  const { written, skipped, error, cancelled } = await execute(dryRun ? [] : auto, {
    ui: {
      ...progress(),
      warn: (err, todo) =>
        p.log.warn(
          [`${err.message}`, "The wizard went on without this step. Run these yourself:", ...todo.map((cmd) => `  $ ${cmd.map(quote).join(" ")}`)]
            .join("\n"),
        ),
    },
  });
  if (cancelled || error) {
    if (error) p.log.error(error.message);
    if (project) showWritten(root, written);
    return cancelled ? stop("Setup cancelled.", 130) : stop("Setup didn't finish. Fix the error above and run the wizard again.", 1);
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

  // An agent never starts another one: it gets the next steps instead.
  if (runner) {
    if (dryRun) {
      p.outro("Dry run: nothing was changed.");
      return 0;
    }
    const pending = manual.length > 0 || skipped.length > 0;
    const logins = agents.filter((a) => a.login).map((a) => `In ${a.name}, ${a.login} to log in to Honeybadger.`);
    p.outro(nextSteps({ agents: list(agents), project, region, dir: away && homePath(away), pending, prompt: prompt(region), logins }));
    return 0;
  }

  if (dryRun) {
    showPrompt(agents, away, region);
    p.outro("Dry run: nothing was changed.");
    return 0;
  }

  // Start an agent, or say how to.
  // Steps the wizard left to the user: without them, an agent may not have the skills or the MCP server yet.
  const pending = manual.length > 0 || skipped.length > 0;
  const agent = await pickLaunch(agents, { skip: args["no-launch"], yes });
  if (!agent) {
    showPrompt(agents, away, region);
    p.outro(pending ? "Almost done. Finish the steps above, then start your agent." : "Honeybadger is installed.");
    return 0;
  }
  p.outro(
    `Starting ${agent.name}. ${agent.login ? loginLine(agent) : "When it asks, log in to Honeybadger in your browser."}` +
      (pending ? " The steps above still need doing." : ""),
  );
  const dir = project ? root : process.cwd();
  const result = spawn.sync(agent.bin, agent.launch(prompt(region), dir), { stdio: "inherit", cwd: project ? root : undefined });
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

/** How to log in to the MCP server in an agent that doesn't ask. */
function loginLine(agent) {
  return `To log in to Honeybadger, ${agent.login}.`;
}

/** How to start an agent. dir is where, if not the current directory. region is the account's. */
function showPrompt(agents, dir, region) {
  const [agent] = agents;
  if (agents.length === 1 && agent.bin && agent.launch) {
    const cd = dir ? `cd ${quote(dir)} && ` : "";
    const command = `${cd}${agent.bin} ${agent.launch(prompt(region), dir ?? process.cwd()).map(quote).join(" ")}`;
    p.note(agent.login ? `${command}\n\n${loginLine(agent)}` : command, "Start your agent with");
  } else {
    const names = list(agents, "disjunction");
    const logins = agents.filter((a) => a.login).map((a) => `\n\nIn ${a.name}, ${a.login} to log in to Honeybadger.`);
    p.note(prompt(region) + logins.join(""), `Start ${names} in ${dir ? homePath(dir) : "this directory"} and ask`);
  }
}

/** The repo files a project run wrote, if any. */
function showWritten(root, written) {
  if (written.length === 0) return;
  p.note(`${projectPaths(root, written).join("\n")}\n\nCommit these files if you want to share this setup with your team.`, "Files written");
  for (const path of ampWriteMeta(root, written)) {
    p.log.warn(`Amp also wrote ${path}, its own record of the change. Don't commit it: it's for this machine only. To keep git from listing it, add it to .gitignore.`);
  }
}

class NoTerminal extends Error {}

/** Runs a prompt; returns undefined if the user cancels (Ctrl-C). */
async function ask(question) {
  if (!process.stdin.isTTY) throw new NoTerminal();
  const answer = await question();
  return p.isCancel(answer) ? undefined : answer;
}

function stop(message = "Setup cancelled.", code = 0) {
  p.cancel(message);
  return code;
}

/** `git status --porcelain` lines, none outside a git repo, or null if git takes longer than timeout. */
export function uncommittedChanges(timeout = GIT_TIMEOUT) {
  // --no-optional-locks: otherwise git status can rewrite .git/index
  const result = spawn.sync("git", ["--no-optional-locks", "status", "--porcelain"], { encoding: "utf8", timeout, killSignal: "SIGKILL" });
  if (result.status !== 0) return result.error?.code === "ETIMEDOUT" ? null : [];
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
  const sharedSkills = honeybadgerSkillsIn([join(homedir(), ".agents", "skills")]);
  // The agents' CLIs are slow to start, so they're asked together.
  const plugins = async (ids) => Object.fromEntries(await Promise.all(ids.map(async (id) => [id, await findPlugin(id)])));
  if (scope === "project") {
    // Global setup, only for the notes about skills loading twice
    return {
      plugins: await plugins(["codex", "copilot", "claude"].filter(picked)),
      sharedSkills,
      projectFiles: {
        githubMcp: existsSync(join(root, ".github", "mcp.json")),
        mcpJson: existsSync(join(root, ".mcp.json")),
        ampServer: ampHasServer(root),
      },
      ...(agents.some((agent) => agent.id === "copilot") ? { copilotDisabled: copilotDisablesHoneybadger() } : {}),
    };
  }
  // Any plugin agent on PATH, picked or not: with the shared folder, its plugin would load the skills twice.
  const shared = usesSharedFolder(agents, { sharedSkills });
  const listed = ["claude", ...(shared ? [] : ["codex", "copilot"])].filter(picked);
  const [servers, found, names] = await Promise.all([
    mcpServerNames(["codex", "github-copilot-cli"]),
    plugins(shared ? all.filter((agent) => agent.plugin && agent.bin).map((agent) => agent.id) : []),
    Promise.all(listed.map(marketplaces)),
  ]);
  const state = {
    marketplaces: {},
    plugins: found,
    sharedSkills,
    servers,
    copilotDisabled: copilotDisablesHoneybadger(),
    codexComments: codexConfigHasComments(),
  };
  // A CLI that can't list its marketplaces gets no entry
  listed.forEach((id, i) => {
    if (names[i]) state.marketplaces[id] = names[i];
  });
  return state;
}

/** Names of a CLI's plugin marketplaces, or undefined if it can't list them. */
async function marketplaces(bin) {
  const stdout = await output(bin, ["plugin", "marketplace", "list", "--json"]);
  return (stdout !== undefined && parseMarketplaces(stdout)) || undefined;
}

/** { installed: true or false, sources? }, or installed: null if the agent's CLI can't say. */
async function findPlugin(id) {
  const [args, parse] = {
    claude: [["plugin", "list", "--json"], parseClaudePlugins],
    // Without --marketplace, Codex also downloads OpenAI's plugin catalog when its copy is over 3 hours old.
    codex: [["plugin", "list", "--marketplace", MARKETPLACE, "--json"], parseCodexPlugins],
    copilot: [["plugin", "list", "--json"], parseCopilotPlugins],
    pi: [["list"], (stdout) => parsePiPackages(stdout, piSource())],
  }[id];
  const stdout = await output(id, args);
  return (stdout !== undefined && parse(stdout)) || { installed: null };
}

// How long a check may take. The agents' CLIs answer in a few seconds, but Codex has been seen to wait on the
// network for minutes.
const CHECK_TIMEOUT = 15_000;

/**
 * A command's stdout, or undefined if it fails. A check that takes longer than CHECK_TIMEOUT gets one more
 * try: the slow runs seen so far were rare, and a missing answer can send the plan down the wrong path.
 */
async function output(bin, args) {
  const options = { timeout: CHECK_TIMEOUT, env: commandEnv(bin) };
  let result = await exec(bin, args, options);
  if (result.error?.code === "ETIMEDOUT") result = await exec(bin, args, options);
  return result.status === 0 ? result.stdout : undefined;
}

function describe(step) {
  if (step.cmd) {
    const cmd = `  $ ${step.cmd.map(quote).join(" ")}`;
    return step.ignoreFailure ? `${cmd}  (if present)` : cmd;
  }
  if (step.remove) return `  add-mcp: remove ${step.name} from ${step.mcp.join(", ")}`;
  // The wizard writes Antigravity's config itself; add-mcp writes the rest.
  const own = step.mcp.filter((agent) => agent === "antigravity");
  const rest = step.mcp.filter((agent) => !own.includes(agent));
  const ownFile = step.local ? ".agents/mcp_config.json" : "~/.gemini/config/mcp_config.json";
  return [
    ...(rest.length > 0 ? [`  add-mcp: ${step.name} = ${step.url} for ${rest.join(", ")}`] : []),
    ...(own.length > 0 ? [`  ${ownFile}: ${step.name} = ${step.url} for antigravity`] : []),
  ].join("\n");
}

const quote = (arg) => shellQuote(arg);
