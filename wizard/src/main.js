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
import { describe, loginItems, manualCommands, missingCli, planText, sessionNames, summaryExtras, thenLine } from "./report.js";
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
  looksLikeApp,
  mcpConfigFiles,
  mcpServerNames,
  parseCodexPlugins,
  parseCopilotPlugins,
  parseMarketplaces,
  parseClaudePlugins,
  parsePiPackages,
  projectPaths,
  findRepo,
  shellQuote,
} from "./install.js";

const IDS = AGENTS.map((agent) => agent.id).join(", ");
// Wrapped to fit 80 columns under the --agent option
const WRAPPED_IDS = IDS.replace(/(.{1,60})(, |$)/g, (_, line, sep) => `${line}${sep.trim()}\n`)
  .trimEnd().replaceAll("\n", `\n${" ".repeat(21)}`);

const HELP = `Set up Honeybadger with your coding agent.

Installs the Honeybadger skills and MCP server for your coding agents, then
offers to start one to add Honeybadger to the app in this directory. Where it
can't ask questions, it prints a plan and installs nothing until it's run with
--yes.

Usage: npx -y @honeybadger-io/wizard@latest [options]

Options:
  --agent <id>       Agent to set up; repeat for more than one (default: ask, or
                     the agent running the wizard)
                     ${WRAPPED_IDS}
  --region <us|eu>   Your Honeybadger account's region (default: ask; required
                     when the wizard can't ask)
  --scope <global|project>
                     Set up for all your projects, or just this one
                     (default: ask; required when the wizard can't ask)
  --tools-only       Install only the skills and MCP server; don't add
                     Honeybadger to this app
  --dry-run          Print the plan and change nothing
  --no-input         Never ask questions. If the wizard needs an answer, it
                     lists the missing flags and stops instead of waiting
  -y, --yes          Install without asking. Use it only when the plan is
                     approved. Skips the questions and checks, and sets up the
                     agents named with --agent. In a terminal, it then starts
                     the first of them to add Honeybadger to the app, unless
                     --tools-only is set
  -h, --help         Show this help
`;

export async function main(argv) {
  try {
    return await wizard(argv);
  } catch (err) {
    if (!(err instanceof NoTerminal)) throw err;
    console.error(missingFlagsMessage(["agent", "region", "scope"], { ids: AGENTS.map((agent) => agent.id) }));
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
        "tools-only": { type: "boolean" },
        "dry-run": { type: "boolean" },
        "no-input": { type: "boolean" },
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
  const toolsOnly = args["tools-only"];
  // tty is whether the wizard may ask questions: a terminal, without --no-input, and not in CI. Detection uses
  // the terminal itself, since IDE terminals set some agents' variables.
  const noInput = Boolean(args["no-input"]);
  const ci = isCI();
  const tty = Boolean(process.stdin.isTTY) && !noInput && !ci;
  canAsk = tty;
  const runner = detectAgent(process.env, Boolean(process.stdin.isTTY));
  const missing = missingFlags({ ...args, agents: requested }, { agent: runner, tty });
  if (missing.length > 0) {
    const names = Object.fromEntries(AGENTS.map((agent) => [agent.id, agent.name]));
    const given = { agents: requested, region: args.region, scope: args.scope };
    console.error(missingFlagsMessage(missing, { agent: runner, tty, yes, noInput, ci, given, ids: AGENTS.map((agent) => agent.id), names }));
    return 2;
  }
  // A person at a terminal answers questions. Any other run got every answer as a flag.
  const asking = tty && !runner && !yes;
  // Who reads the output: a person at a terminal, or else an agent or script, which a run that can't ask words
  // its plan, summary and next steps for, so a plan and its approved run say the same things.
  const person = tty && !runner;
  // A run that can't ask installs nothing without --yes, and neither does --dry-run. It prints the plan as plain
  // text, for the agent or script to show the user. A person's dry run asks the questions, then shows the summary.
  const plain = !asking && (dryRun || !yes);
  const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

  if (!plain) {
    if (process.stdout.isTTY) {
      const details = [
        ["release", `honeybadger wizard v${version}`],
        ["supplied by", "honeybadger.io"],
        ["agents", AGENTS.filter((agent) => agent.id !== "other").map((agent) => agent.name).join(", ")],
      ];
      process.stdout.write(`\n${banner({ columns: process.stdout.columns, color: colorSupport(), details })}\n`);
    }
    p.intro("Honeybadger setup");
  }
  const fail = (error, message) => {
    if (!plain) {
      p.log.error(error);
      return stop(message, 1);
    }
    console.error(`${error}\n${message}`);
    return 1;
  };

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

  const repo = findRepo(process.cwd());
  const root = repo?.root;
  if (repo === undefined) return fail(`git didn't find this project's root in ${GIT_TIMEOUT / 1000} seconds.`, "Setup cancelled. Nothing was installed.");
  const scope =
    args.scope ??
    (await ask(() =>
          p.select({
            message: "Install the skills and MCP server for all your projects, or just this one?",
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
    return fail("The wizard won't set up one project here, because this project's root is your home directory.",
      "Run the wizard in your app's directory, or set up all projects with --scope global.");
  }
  // In project scope everything happens at the repo root, wherever the wizard was started.
  const away = project && root !== process.cwd() ? root : undefined;

  // What happens after installing: "app" (add Honeybadger to this app), "tools" (--tools-only), or "noApp".
  // Outside an app there's nothing to add Honeybadger to: all projects just get the tools.
  const inApp = looksLikeApp(process.cwd(), root);
  // A git repo with no app file may still be an app, in a language the check doesn't know. A person is offered an
  // agent there, but not by default. A run that can't ask treats it as not an app: nobody can say no.
  const maybeApp = !inApp && !project && asking && repo.git;
  let next = toolsOnly ? "tools" : inApp || maybeApp ? "app" : "noApp";
  // A dry run only warns: it changes nothing, so there's nothing to stop.
  const confirm = async (message) => dryRun || (await ask(() => p.confirm({ message, initialValue: false })));
  if (!inApp && project && asking) {
    p.log.warn(`This doesn't look like an app directory. The wizard found no package.json, Gemfile or other app file in ${homePath(root)}.`);
    const go = await confirm("Install the skills and MCP server for this project anyway?");
    if (!go) return stop("Nothing was installed. Run the wizard again from your app's directory.");
    next = toolsOnly ? "tools" : "app";
  }

  // Notes for a plain plan, which shows them all together, and what the user may do before approving it
  const notes = [];
  const before = [];
  // Files change here when an agent adds Honeybadger to the app, and in project scope, where the wizard writes
  // them. A person is asked about the first; a plan notes both.
  // Not for a git repo with no app file, where no agent starts unless the person says so: no extra git command.
  const checkChanges = (next === "app" && !maybeApp && (asking || plain)) || (plain && project);
  const changes = checkChanges ? uncommittedChanges() : [];
  if (plain) {
    if (changes?.length > 0) {
      before.push(!project
        ? "This repository has uncommitted changes, and adding Honeybadger to this app would edit files in it. The user may want to commit or stash their changes first."
        : next === "app"
          ? "This repository has uncommitted changes. The wizard would write files in it, and adding Honeybadger to this app would edit more. The user may want to commit or stash their changes first."
          : "This repository has uncommitted changes, and the wizard would write files in it. The user may want to commit or stash their changes first.");
    }
  } else if (checkChanges && !(await changesOk(changes, confirm, inApp))) {
    return stop(`Commit or stash ${changes === null ? "any" : "your"} changes, then run the wizard again.`);
  }

  // Pick the agents. Ones with their CLI on PATH start checked; the others
  // still work, they just can't be started for you.
  const all = AGENTS.map((agent) => ({ ...agent, bin: findBin(agent.bins) }));
  const installed = all.filter((agent) => agent.bin);
  // Without --agent, a run that can't ask sets up the agent running it.
  const detected = requested.length === 0 && Boolean(runner?.id);
  let agents;
  if (requested.length > 0 || detected) {
    const ids = detected ? [runner.id] : requested;
    agents = all.filter((agent) => ids.includes(agent.id));
  } else {
    const ids = await ask(() =>
      p.multiselect({
        message: "Which agents should get the skills and MCP server?",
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
  const checking = plain ? undefined : progress();
  checking?.start(person ? "Checking your agents" : "Checking the agents");
  const state = await findState(all, agents, scope, root);
  checking?.clear();
  const steps = plan(agents, region, { scope, root, cwd: process.cwd(), state });
  const infos = [...(away ? [`Setting up the project at ${homePath(away)}.`] : []), ...steps.filter((step) => step.info).map((step) => step.info)];
  // Steps for the user: commands to run, or MCP config to add
  const manual = steps.filter((step) => step.manual || step.snippet);
  const auto = steps.filter((step) => step.cmd || step.mcp);
  // The config files add-mcp and the wizard write, shown as ~/... globally and relative to the root in a project
  const mcpAgents = [...new Set(auto.filter((step) => step.mcp && !step.remove).flatMap((step) => step.mcp))];
  const files = Object.fromEntries(Object.entries(await mcpConfigFiles(mcpAgents, { local: project, cwd: root }))
    .map(([agent, file]) => [agent, { ...file, path: project ? projectPaths(root, [file.path])[0] : homePath(file.path) }]));
  // For an agent: every agent loads the skills and MCP server only in a new session
  const session = sessionNames(agents);
  const restart = `Start a new ${session} session to load the skills and MCP server.`;
  // For an agent's plan: how the user adds Honeybadger to this app, and to an app later outside an app. The browser
  // login happens in that session, so it's said here rather than in the list before it. The prompt ends with a
  // period, so the quote needs none after it.
  const loginThere = "The first time that session uses the Honeybadger MCP server, it asks the user to log in to Honeybadger in their browser.";
  const askUser = `Then, to add Honeybadger to this app, the user starts a new ${session} session in ${process.cwd()} and enters: "${prompt(region)}" ${loginThere}`;
  const later = { project, pending: manual.length > 0 };

  if (plain) {
    if (project && !inApp) {
      notes.push(`This doesn't look like an app directory. The wizard found no package.json, Gemfile or other app file in ${homePath(root)}, but will still write the project's files there.`);
    }
    // A person at a terminal can get a plan too, with --dry-run --yes
    const you = person;
    const found = launchable(agents);
    const command = auto.length === 0 ? undefined : [
      "npx", "-y", `@honeybadger-io/wizard@${version}`, ...agents.flatMap((agent) => ["--agent", agent.id]),
      "--region", region, "--scope", scope, ...(toolsOnly ? ["--tools-only"] : []),
      // In CI too, so the approved run never starts an agent, wherever it runs
      ...(noInput || ci ? ["--no-input"] : []), "--yes",
    ];
    // Run in a terminal, the approved command starts an agent after installing, unless an agent runs it, it has
    // --no-input, or it's in CI
    const start = you
      ? startLine(agents, { yes: true, tty: true })
      : !runner && command && found.length > 0 && !noInput && !ci
        ? `Then, to add Honeybadger to this app: when the command below runs in a terminal, it starts ${found[0].name} to do it. ` +
          `Otherwise, the user starts a new ${session} session here and uses the honeybadger-get-started skill. ${loginThere}`
        : askUser;
    const then = thenLine(next, { you, start, later });
    // Adding Honeybadger to this app next starts a new session, so the plan doesn't also say to restart
    const app = !you && next === "app";
    console.log(planText({
      version, agents, detected, scope, root, region, steps, before, notes: [...infos, ...notes], then, command, cwd: process.cwd(),
      restart: you || app ? undefined : restart, files, you, login: !app,
    }));
    return 0;
  }

  for (const info of infos) p.log.info(info);
  // The agents whose CLI is missing, when the wizard can install nothing itself: the user's commands are the install
  const noCli = auto.length === 0 ? missingCli(agents) : [];
  if (auto.length > 0 || manual.length > 0) {
    // The wizard asks about starting an agent only when it will offer one: next is the app, and one can be started
    const asksToStart = maybeApp && next === "app" && launchable(agents).length > 0;
    // Only a person's dry run says what comes next. A person's real run asks about starting an agent right after
    // installing, and an agent's run ends with its next steps. (An agent's dry run prints the plan instead.)
    const then = person && dryRun ? thenLine(next, { you: true, maybeApp: asksToStart, start: startLine(agents, { yes, tty }), later }) : undefined;
    // A person who doesn't start an agent is told to start a new session at the end instead
    const extras = summaryExtras({ manual, agents, then, restart: person ? undefined : restart, you: person, missing: noCli });
    const body = [...auto.map((step) => `${step.title}\n${describe(step, files)}`), extras].join("\n\n");
    p.note(body, project ? "Installation summary for this project" : "Installation summary");
    if (!dryRun && asking && auto.length > 0) {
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
    if (project) showWritten(root, written, person);
    return cancelled ? stop("Setup cancelled.", 130) : stop("Setup didn't finish. Fix the error above and run the wizard again.", 1);
  }
  if (project) showWritten(root, written, person);
  // A person's dry run installed nothing, so there's nothing to do yet: the summary listed the steps. When the
  // commands are the whole install, the summary points at them, so they're shown.
  for (const step of dryRun && noCli.length === 0 ? [] : manual) {
    if (step.snippet && step.note) {
      p.note(`${step.note}\n${step.snippet}`, step.title);
    } else if (step.snippet) {
      p.note(
        `URL: ${step.url}\nTransport: HTTP\n\nMost agents take it in this format:\n${step.snippet}\n\n` +
          "If yours uses another format or location, its docs say how to add an HTTP MCP server.",
        step.title,
      );
    } else {
      p.note(manualCommands(step), `${step.title} by running`);
    }
  }
  // Logins a person starts in an agent's own session, with the other steps left to them
  if (person && !dryRun) {
    for (const agent of agents.filter((a) => a.login)) p.log.info(`In ${agent.name}, ${agent.login} to log in to Honeybadger.`);
  }

  // Steps the wizard left to the user: without them, an agent may not have the skills or the MCP server yet.
  const pending = manual.length > 0 || skipped.length > 0;

  // An agent never starts another one, and a run that can't ask can't start one: they get the next steps instead.
  if (!person) {
    // Pi's login command is in a box above by now
    const logins = loginItems(agents, manual, { pi: "above" });
    p.outro(nextSteps({
      agents: list(agents), session, project, region, dir: away ?? process.cwd(), pending, missing: noCli, prompt: prompt(region),
      logins, addToApp: next === "app", toolsOnly: next === "tools",
    }));
    return 0;
  }

  if (dryRun) {
    p.outro("Dry run: nothing was installed. Run the wizard again without --dry-run to install.");
    return 0;
  }

  // Agents load new skills and MCP servers only in a new session. Where the wizard shows how to start an agent,
  // that's said already. "Almost done" names every step still left, the logins in an agent included.
  const done = "Honeybadger's skills and MCP server are installed.";
  // An ending with nothing to start here. app is false where there's no app to add Honeybadger to: a global install
  // covers the app too, so the skill adds Honeybadger there, and a project install covers only this directory.
  const loadOnly = (app) => {
    const again = app ? "" : project
      ? " To add Honeybadger to an app, run the wizard from your app's directory."
      : " To add Honeybadger to an app, start a new agent session in the app's directory and ask it to use the honeybadger-get-started skill.";
    p.outro(pending
      ? `Almost done. ${leftToDo(manual, skipped, agents)}. Then start a new ${session} session to load the skills and MCP server.${again}`
      : `${done} Start a new ${session} session to load them.${again}`);
    return 0;
  };
  // With --tools-only the person asked for only the skills and MCP server, so nothing about adding Honeybadger
  if (next === "tools") return loadOnly(true);
  if (next === "noApp") return loadOnly(false);

  // Start an agent, or say how to. In a git repo with no app file, the changes are checked only once the person
  // picks an agent, so saying no costs no git command.
  let agent = await pickLaunch(agents, { yes, tty, app: inApp });
  if (agent && maybeApp && !(await changesOk(uncommittedChanges(), confirm, inApp))) agent = undefined;
  // Where no app file was found, a person who said no to starting an agent gets the same ending as outside an app,
  // with no prompt. With no agent the wizard can start, there was no question, so the prompt still shows.
  if (!agent && !inApp && launchable(agents).length > 0) return loadOnly(false);
  if (!agent) {
    showPrompt(agents, away, region);
    const here = away ? `in ${homePath(away)}` : "here";
    p.outro(pending
      ? `Almost done. ${leftToDo(manual, skipped, agents, { prompt: true })}. Then start a new ${session} session ${here} and give it the prompt above.`
      : done);
    return 0;
  }
  // An agent with its own login step had it shown above, with the other steps
  const also = leftToDo(manual, skipped, agents.filter((a) => a !== agent));
  p.outro(
    `Starting ${agent.name}.${agent.login ? "" : " When it asks, log in to Honeybadger in your browser."}` +
      (pending ? ` Also ${also[0].toLowerCase()}${also.slice(1)}.` : ""),
  );
  const dir = project ? root : process.cwd();
  const result = spawn.sync(agent.bin, agent.launch(prompt(region), dir), { stdio: "inherit", cwd: project ? root : undefined });
  return result.status ?? 1;
}

/** The agents pickLaunch can start. */
function launchable(agents) {
  return agents.filter((agent) => agent.bin && agent.launch);
}

/**
 * A person's "Then" line: how an agent would get started, matching pickLaunch. Only a dry run shows a person that
 * line, so it describes what the real run would do.
 */
function startLine(agents, { yes, tty }) {
  const found = launchable(agents);
  const what = "to add Honeybadger to this app.";
  if (found.length > 0 && yes && tty) return `Then the wizard would start ${found[0].name} ${what}`;
  if (found.length === 0 || yes) return `Then the wizard would show how to start your agent ${what}`;
  return `Then the wizard would offer to start ${found.length === 1 ? found[0].name : "one of your agents"} ${what}`;
}

/**
 * Warns about uncommitted changes (null if git didn't say), which the agent about to start would mix its edits
 * into, and asks whether to go on. app is false where no app file was found. True to go on: there are none, or the
 * person said yes.
 */
async function changesOk(changes, confirm, app = true) {
  const edits = `An agent adding Honeybadger to this ${app ? "app" : "project"} will edit files here.`;
  if (changes === null) {
    p.log.warn(`git didn't say whether you have uncommitted changes in ${GIT_TIMEOUT / 1000} seconds. ${edits}`);
    return confirm("Continue anyway?");
  }
  if (changes.length === 0) return true;
  const shown = changes.slice(0, 10).join("\n");
  const more = changes.length > 10 ? `\n...and ${changes.length - 10} more` : "";
  p.log.warn(`You have uncommitted changes. ${edits} To review its edits separately, commit or stash your changes first.\n${shown}${more}`);
  return confirm("Continue anyway?");
}

/**
 * Returns the agent to start, or undefined to print the prompt instead. app is false where no app file was found:
 * the question says so, and no is the default answer.
 */
async function pickLaunch(agents, { yes, tty, app = true }) {
  const found = launchable(agents);
  // Without a terminal, with --no-input or in CI, an interactive agent would hang
  if (found.length === 0 || !tty) return undefined;
  if (yes) return found[0];
  const question = (who) => (app ? `Start ${who} to add Honeybadger to this app?` : `No app found here. Start ${who} to add Honeybadger to this project anyway?`);
  if (found.length === 1) {
    const go = await ask(() => p.confirm({ message: question(found[0].name), initialValue: app }));
    return go ? found[0] : undefined;
  }
  const id = await ask(() =>
    p.select({
      message: question("an agent"),
      options: [
        ...found.map((a) => ({ value: a.id, label: `Start ${a.name}` })),
        // Where no app file was found, no means no agent at all, not one the person starts
        { value: "none", label: app ? "No, I'll start one myself" : "No" },
      ],
      initialValue: app ? found[0].id : "none",
    }),
  );
  return found.find((a) => a.id === id);
}

/**
 * Every step still left to the person, as one sentence: "Run `pi mcp login honeybadger`, log in from Antigravity
 * CLI, and add the MCP server to your other agent with the config above". Commands are named so they can't be
 * mistaken for the prompt box: one in full, several by their boxes. skipped are commands the wizard couldn't run,
 * which it showed in a warning. agents are those whose own login step (Antigravity's /mcp) is left. prompt is true
 * when the prompt's box comes after the other boxes, so "above" would point at it.
 */
function leftToDo(manual, skipped, agents, { prompt = false } = {}) {
  const above = prompt ? "before the prompt" : "above";
  const commands = [...manual.filter((step) => step.manual).flatMap((step) => step.manual), ...skipped];
  const boxes = manual.filter((step) => step.manual).length + (skipped.length > 0 ? 1 : 0);
  const steps = [
    ...(commands.length === 1 ? [`run \`${commands[0].map(quote).join(" ")}\``] : []),
    ...(commands.length > 1 ? [`run the commands in the box${boxes > 1 ? "es" : ""} ${above}`] : []),
    ...agents.filter((agent) => agent.login).map((agent) => `log in from ${agent.name}`),
    ...manual.filter((step) => step.snippet).map((step) => `${step.title[0].toLowerCase()}${step.title.slice(1)} with the config ${above}`),
  ];
  const text = new Intl.ListFormat("en").format(steps);
  return text ? `${text[0].toUpperCase()}${text.slice(1)}` : "";
}

/**
 * How to start an agent: the prompt to ask it, never a shell command, which doesn't copy cleanly out of the box. dir
 * is where, if not the current directory. region is the account's. Logins are in the summary's "After installing" list.
 */
function showPrompt(agents, dir, region) {
  p.note(prompt(region), `Start a new ${sessionNames(agents)} session in ${dir ? homePath(dir) : "this directory"} and ask`);
}

/** The repo files a project run wrote, if any. person is whether a person reads it, or an agent. */
function showWritten(root, written, person) {
  if (written.length === 0) return;
  const share = person
    ? "Commit these files if you want to share this setup with your team."
    : "The user can commit these files to share this setup with their team. Don't commit them unless the user asks.";
  p.note(`${projectPaths(root, written).join("\n")}\n\n${share}`, "Files written");
  for (const path of ampWriteMeta(root, written)) {
    p.log.warn(`Amp also wrote ${path}, where it records when it last changed its settings. You don't need to commit it.`);
  }
}

class NoTerminal extends Error {}

// Whether ask() may ask: a terminal, without --no-input, and not in CI. Set by wizard().
let canAsk = false;

/** Runs a prompt; returns undefined if the user cancels (Ctrl-C). */
async function ask(question) {
  if (!canAsk) throw new NoTerminal();
  const answer = await question();
  return p.isCancel(answer) ? undefined : answer;
}

// The default is for stops before installing. A stop during the install says only "Setup cancelled."
function stop(message = "Setup cancelled. Nothing was installed.", code = 0) {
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

const quote = (arg) => shellQuote(arg);
