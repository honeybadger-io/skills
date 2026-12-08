// The plan: what a run would install and remove, what the user does afterwards, and what comes next. A run that
// can't ask questions prints it as plain text; a person sees the same sections in the installation summary.

import { shellQuote } from "./install.js";

export const GUIDE = "https://docs.honeybadger.io/agent-setup.md";

const quote = (arg) => shellQuote(arg);

/**
 * One step the wizard runs: its command, or what add-mcp or the wizard writes. files maps each MCP agent id to
 * { path, servers }: its config file as shown, and the server names already in it. Without it, the step names the
 * agents instead of their files.
 */
export function describe(step, files = {}) {
  if (step.cmd) {
    const cmd = `  $ ${step.cmd.map(quote).join(" ")}`;
    return step.ignoreFailure ? `${cmd}  (if present)` : cmd;
  }
  if (step.remove) return `  add-mcp: remove ${step.name} from ${step.mcp.join(", ")}`;
  // The wizard writes Antigravity's config itself; add-mcp writes the rest.
  const own = step.mcp.filter((agent) => agent === "antigravity");
  const rest = step.mcp.filter((agent) => !own.includes(agent));
  const ownFile = step.local ? ".agents/mcp_config.json" : "~/.gemini/config/mcp_config.json";
  const replaces = (agent) => (files[agent]?.servers?.includes(step.name) ? ` (replaces its ${step.name} entry)` : "");
  const listed = rest.length > 0 && rest.every((agent) => files[agent]);
  // Agents can share a file, like a project's .mcp.json, so each is listed once.
  const paths = new Map();
  for (const agent of listed ? rest : []) {
    if (!paths.has(files[agent].path) || replaces(agent)) paths.set(files[agent].path, replaces(agent));
  }
  return [
    ...(listed ? [`  add-mcp: ${step.name} = ${step.url}`, ...[...paths].map(([path, note]) => `    ${path}${note}`)] : []),
    ...(rest.length > 0 && !listed ? [`  add-mcp: ${step.name} = ${step.url} for ${rest.join(", ")}`] : []),
    // The wizard writes Antigravity's file itself, so there's no add-mcp
    ...(own.length > 0 ? [`  ${step.name} = ${step.url}`, `    ${files.antigravity?.path ?? ownFile}${replaces("antigravity")}`] : []),
  ].join("\n");
}

/** A manual step's commands, joined with && so a failed command stops the rest when they're pasted together. */
export function manualCommands(step) {
  return step.manual.map((cmd) => cmd.map(quote).join(" ")).join(" &&\n");
}

const indent = (text, spaces) => text.split("\n").map((line) => `${" ".repeat(spaces)}${line}`).join("\n");

/**
 * What the user does after installing, as "  - " lines. detail: true includes each step's commands or config,
 * for a plan nobody sees the rest of the run of. A step with a note always shows it, with its config, since the
 * note says what to do first. you: true speaks to a person rather than about the user. restart is the line telling
 * them to restart Claude Code, if it applies.
 */
export function userSteps(manual, agents, { detail = false, you = false, restart, login = true } = {}) {
  return [...manualSteps(manual, { detail }), ...afterSteps(agents, { you, restart, login, manual, detail })];
}

/**
 * The user's install steps, as "  - " lines: commands to run or config to add. detail is as for userSteps. A login
 * step, like Pi's, is listed with the other logins instead.
 */
export function manualSteps(manual, { detail = false } = {}) {
  return manual.filter((step) => !step.loginFor).map((step) => {
    if (step.note) return `  - ${step.title}. ${step.note}\n${indent(step.snippet, 6)}`;
    if (!detail) {
      const shown = step.snippet ? "The config is" : step.manual.length === 1 ? "The command is" : "The commands are";
      return `  - ${step.title}. ${shown} shown after installing.`;
    }
    return step.snippet
      ? `  - ${step.title}:\n${indent(step.snippet, 6)}`
      : `  - ${step.title} by running:\n${indent(manualCommands(step), 6)}`;
  });
}

/**
 * What the user does once everything is installed, as "  - " lines: start a new session, and log in. login: false
 * leaves out the browser login, for a plan whose Then line says it. manual holds any login steps, like Pi's, and
 * detail shows their commands.
 */
export function afterSteps(agents, { you = false, restart, login = true, manual = [], detail = false } = {}) {
  const lines = [];
  if (restart) lines.push(`  - ${restart}`);
  return [...lines, ...loginSteps(agents, manual, { you, browser: login, pi: detail ? "command" : "later" })];
}

const upper = (text) => `${text[0].toUpperCase()}${text.slice(1)}`;

/**
 * How the user logs in to Honeybadger in each agent, as [agent, how] pairs: agents with their own login step (Pi's
 * command, Antigravity's /mcp), then the rest, which ask in the browser, unless browser is false. own is true when
 * any agent has its own step. you is true when a person reads it. pi says how Pi's command is shown: "command"
 * (in full), "later" (shown after installing) or "above" (shown above).
 */
export function loginItems(agents, manual = [], { you = false, browser = true, pi = "later" } = {}) {
  const steps = manual.filter((step) => step.loginFor);
  const own = new Set([...steps.map((step) => step.loginFor), ...agents.filter((agent) => agent.login).map((agent) => agent.id)]);
  const name = (id) => agents.find((agent) => agent.id === id)?.name ?? id;
  const items = [
    ...steps.map((step) => [name(step.loginFor), pi === "command" ? `run \`${manualCommands(step)}\``
      : pi === "above" ? "run the command shown above" : "run a command, shown after installing"]),
    ...agents.filter((agent) => agent.login).map((agent) => [agent.name, agent.login]),
  ];
  const rest = agents.filter((agent) => !own.has(agent.id));
  if (browser && rest.length > 0) {
    const one = rest.length === 1;
    const other = you ? "your other agent" : "the user's other agent";
    // "Your other agents" would read as the unlisted other agent when it's in the run too, so it's "The rest"
    const names = rest.length <= 3
      ? new Intl.ListFormat("en").format(rest.map((agent) => (agent.id === "other" ? other : agent.name)))
      : agents.some((agent) => agent.id === "other") ? "the rest" : `${other}s`;
    items.push([upper(names), `log in from ${you ? "your" : "their"} browser when ${one ? "it first uses" : "they first use"} the MCP server`]);
  }
  return { own: own.size > 0, items };
}

/**
 * The login lines for a list of "  - " steps. With no agent that has its own login step, it's one line about the
 * browser login. Otherwise each agent's login is a sub-item, so it's clear which applies to which.
 */
export function loginSteps(agents, manual = [], { you = false, browser = true, pi = "later" } = {}) {
  const { own, items } = loginItems(agents, manual, { you, browser, pi });
  if (!own) {
    if (!browser) return [];
    return [you
      ? "  - Log in to Honeybadger in your browser when your agent first uses the MCP server."
      : "  - Log in to Honeybadger in their browser when their agent first uses the MCP server."];
  }
  if (items.length === 1) return [`  - Log in to Honeybadger in ${items[0][0]}: ${items[0][1]}.`];
  return ["  - Log in to Honeybadger in each agent:", ...items.map(([who, how]) => `      - ${who}: ${how}.`)];
}

/**
 * The agents' names for "a new ... session", such as "Claude Code or Cursor", or "agent" for more than three or
 * with the other agent, which has no name.
 */
export function sessionNames(agents) {
  if (agents.length === 0 || agents.length > 3 || agents.some((agent) => agent.id === "other")) return "agent";
  return new Intl.ListFormat("en", { type: "disjunction" }).format(agents.map((agent) => agent.name));
}

/** The agents whose CLI isn't on PATH, which is why the wizard can install nothing itself. */
export function missingCli(agents) {
  return agents.filter((agent) => !agent.bin && agent.bins.length > 0);
}

const what = (agent) => (agent.id === "claude" ? "the plugin" : "Honeybadger");

/** For a plan: "The wizard can't find the `claude` command, so it can't install the plugin for Claude Code." */
export function cantFind(agents) {
  return agents.map((agent) => `The wizard can't find the \`${agent.bins[0]}\` command, so it can't install ${what(agent)} for ${agent.name}.`).join(" ");
}

/**
 * For a summary, before the commands are shown: "The wizard can't install the plugin, because it can't find the
 * `claude` command. The user needs to run the commands below." you is true when a person reads it.
 */
export function cantInstall(agents, { you = false } = {}) {
  const why = agents.map((agent) => agents.length === 1
    ? `The wizard can't install ${what(agent)}, because it can't find the \`${agent.bins[0]}\` command.`
    : `The wizard can't install ${what(agent)} for ${agent.name}, because it can't find the \`${agent.bins[0]}\` command.`);
  return [...why, `${you ? "You need" : "The user needs"} to run the commands below.`].join(" ");
}

/**
 * For an agent, when the commands for missing CLIs are shown above: where they work, and when the agent may run
 * them. "The commands above work only where `claude` is on the PATH. Run them yourself only if …" named is true
 * when the sentence before already names the commands, so this one starts "They".
 */
export function runMissing(agents, { named = false } = {}) {
  const bins = new Intl.ListFormat("en").format(agents.map((agent) => `\`${agent.bins[0]}\``));
  const names = new Intl.ListFormat("en").format(agents.map((agent) => agent.name));
  const one = agents.length === 1;
  return `${named ? "They" : "The commands above"} work only where ${bins} ${one ? "is" : "are"} on the PATH. ` +
    `Run them yourself only if the user approves and ${bins} ${one ? "works" : "work"} in your shell. Don't install ${names} to make them work.`;
}

/**
 * How the user adds Honeybadger to an app later, outside an app directory. A global install covers the app too, so
 * the skill does it in a new session there. A project install covers only this directory, so the wizard runs again.
 * pending is true when steps were left for the user.
 */
export function appLater({ project = false, pending = false } = {}) {
  if (project) return "To add Honeybadger to an app, the user can run the wizard in that app's directory.";
  return `To add Honeybadger to an app later, ${pending ? "once the steps above are done, " : ""}` +
    "the user can start a new session in that app's directory and use the honeybadger-get-started skill.";
}

/**
 * The "Then" line. next is "app" (add Honeybadger to this app next), "tools" (--tools-only) or "noApp" (not an
 * app directory). With next "app", start is the whole line: for a person, how an agent would get started, and for an
 * agent's plan, what the user does. Both describe, since a plan's only instructions are in its last paragraph.
 * maybeApp is a git repo with no app file where the wizard will ask a person whether to start an agent. later is
 * appLater's options. A person, and a --tools-only run, get no line when nothing follows the install.
 */
export function thenLine(next, { you = false, start, maybeApp = false, later } = {}) {
  // Only a dry run shows a person this line, so it says what the real run would do
  if (you && maybeApp) return "Then the wizard would ask whether to start an agent to add Honeybadger here.";
  if (next === "app") return start;
  // The closing message tells a person what to do next. With --tools-only the user asked for only the skills and MCP
  // server, often for an app that already has Honeybadger, so an agent's plan says nothing more either.
  if (you || next === "tools") return undefined;
  return `Then: nothing else, because this doesn't look like an app directory. ${appLater(later)}`;
}

/**
 * The installation summary's sections after the step list: what the user does afterwards, and what's next. missing
 * is missingCli's agents when the wizard can install nothing itself and the reader is an agent.
 */
export function summaryExtras({ manual, agents, then, restart, you = true, missing = [] }) {
  const who = you ? "you need" : "the user needs";
  // The commands are shown after the summary: listing them as an install step "after installing" would be circular
  const head = missing.length > 0 ? [cantInstall(missing, { you }), ""] : [];
  const steps = missing.length > 0 ? afterSteps(agents, { you, restart, manual }) : userSteps(manual, agents, { you, restart });
  return [...head, `After installing, ${who} to:`, ...steps, ...(then ? ["", then] : [])].join("\n");
}

/**
 * The plan a run that can't ask prints instead of installing. agents are the agent objects, detected is true if
 * --agent defaulted to the agent running the wizard, command is the approved run's arguments (undefined if the
 * wizard can't install anything itself), files is describe's, and you is true when a person reads it. before are
 * notes the user acts on before approving. login: false leaves the browser login out of the lists, for a Then line
 * that says it.
 */
export function planText({ version, agents, detected, scope, root, region, steps, before = [], notes = [], then, command, cwd, restart, files, you = false, login = true }) {
  const auto = steps.filter((step) => step.cmd || step.mcp);
  const manual = steps.filter((step) => step.manual || step.snippet);
  // The plan may be shown to anyone, so it doesn't say "your other agent".
  const names = new Intl.ListFormat("en").format(agents.map((a) => (a.id === "other" ? `${a.name} (any agent that reads ~/.agents/skills)` : a.name)));
  const [agent] = agents;
  const who = you ? "you need" : "the user needs";
  const lines = [
    `Honeybadger wizard ${version}: what this run would do`,
    "",
    detected
      ? `Agents: ${agent.name}, which is running the wizard`
      : `Agents: ${names}`,
    `Scope: ${scope === "project" ? `this project only (${root})` : "all projects"}`,
    `Region: ${region.toUpperCase()}`,
  ];
  if (before.length > 0) lines.push("", "Before installing:", ...before.map((note) => `  ${note}`));
  if (auto.length > 0) {
    lines.push("", "The wizard would run:", ...auto.map((step) => `  ${step.title}\n${indent(describe(step, files), 2)}`));
  }
  // With nothing for the wizard to run, the user's commands are the install, and the rest comes after
  const install = auto.length > 0 ? [] : manualSteps(manual, { detail: true });
  const after = auto.length > 0 ? userSteps(manual, agents, { detail: true, restart, you, login }) : afterSteps(agents, { restart, you, login, manual, detail: true });
  if (install.length > 0) lines.push("", `To install, ${who} to:`, ...install);
  if (after.length > 0) lines.push("", `After installing, ${who} to:`, ...after);
  if (notes.length > 0) lines.push("", "Notes:", ...notes.map((note) => `  ${note.replaceAll("\n", "\n  ")}`));
  lines.push("", ...(then ? [then, ""] : []));
  if (command) {
    lines.push(you ? `To install, run this in ${cwd}:` : `Show the user this plan. If they approve, run this in ${cwd}:`, `  ${command.map(quote).join(" ")}`);
  } else {
    const missing = missingCli(agents);
    const names = new Intl.ListFormat("en").format(agents.map((a) => a.name));
    const why = missing.length > 0 ? cantFind(missing) : `The wizard can't install anything for ${names} itself.`;
    // The listed commands start with the missing command, so they work only where it's on the PATH
    const how = missing.length > 0 ? ` Show the user this plan. There is no wizard command to run for this plan. ${runMissing(missing)}` : " Show the user the commands above. Run them yourself only if the user approves.";
    lines.push(`${why}${you ? "" : how}`);
  }
  lines.push("", "Nothing was installed.");
  return lines.join("\n");
}
