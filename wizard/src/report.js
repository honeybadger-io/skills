// The plan: what a run would install and remove, what the user does afterwards, and what comes next. A run that
// can't ask questions prints it as plain text; a person sees the same sections in the installation summary.

import { shellQuote } from "./install.js";

export const GUIDE = "https://docs.honeybadger.io/agent-setup.md";

const quote = (arg) => shellQuote(arg);

/** One step the wizard runs: its command, or what add-mcp or the wizard writes. */
export function describe(step) {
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
export function userSteps(manual, agents, { detail = false, you = false, restart } = {}) {
  const lines = manual.map((step) => {
    if (step.note) return `  - ${step.title}. ${step.note}\n${indent(step.snippet, 6)}`;
    if (!detail) return `  - ${step.title} (${step.snippet ? "the config is" : "the commands are"} shown after installing)`;
    return step.snippet
      ? `  - ${step.title}:\n${indent(step.snippet, 6)}`
      : `  - ${step.title} by running:\n${indent(manualCommands(step), 6)}`;
  });
  if (restart) lines.push(`  - ${restart}`);
  lines.push(`  - Log in to Honeybadger in ${you ? "your" : "their"} browser the first time a session uses the MCP server.`);
  for (const agent of agents.filter((a) => a.login)) lines.push(`  - In ${agent.name}, ${agent.login}.`);
  return lines;
}

/**
 * The "Then:" line. next is "app" (add Honeybadger to this app next), "tools" (--tools-only) or "noApp" (not an
 * app directory). start, for a person, says how an agent gets started.
 */
export function thenLine(next, { you = false, start } = {}) {
  const later = `To add Honeybadger to an app later, follow ${GUIDE} in that app's directory.`;
  if (next === "app") return you ? `Then: add Honeybadger to this app. ${start}` : `Then: add Honeybadger to this app. After installing, follow ${GUIDE}.`;
  const why = next === "noApp" ? ", because this doesn't look like an app directory" : "";
  return you ? `Then: nothing else${why}.` : `Then: nothing else${why}. ${later}`;
}

/** The installation summary's sections after the step list: what the user does afterwards, and what's next. */
export function summaryExtras({ manual, agents, then, restart, you = true }) {
  const steps = userSteps(manual, agents, { you, restart });
  return [`After installing, ${you ? "you need" : "the user needs"} to:`, ...steps, "", then].join("\n");
}

/**
 * The plan a run that can't ask prints instead of installing. agents are the agent objects, detected is true if
 * --agent defaulted to the agent running the wizard, and command is the approved run's arguments, or undefined if
 * the wizard can't install anything itself.
 */
export function planText({ version, agents, detected, scope, root, region, steps, notes = [], then, command, cwd, restart }) {
  const auto = steps.filter((step) => step.cmd || step.mcp);
  const manual = steps.filter((step) => step.manual || step.snippet);
  const names = new Intl.ListFormat("en").format(agents.map((a) => a.listName ?? a.name));
  const [agent] = agents;
  const lines = [
    `Honeybadger wizard ${version}: what this run would do`,
    "",
    detected
      ? `Agents: ${agent.name}, which is running the wizard. To set up more agents, pass --agent <id> for each one, including --agent ${agent.id}.`
      : `Agents: ${names}`,
    `Scope: ${scope === "project" ? `this project only (${root})` : "all projects"}`,
    `Region: ${region.toUpperCase()}`,
  ];
  if (auto.length > 0) {
    lines.push("", "The wizard will run:", ...auto.map((step) => `  ${step.title}\n${indent(describe(step), 2)}`));
  }
  lines.push("", "After installing, the user needs to:", ...userSteps(manual, agents, { detail: true, restart }));
  if (notes.length > 0) lines.push("", "Notes:", ...notes.map((note) => `  ${note.replaceAll("\n", "\n  ")}`));
  lines.push("", then, "");
  if (command) {
    lines.push(`Show the user this plan. If they approve, run this in ${cwd}:`, `  ${command.map(quote).join(" ")}`);
  } else {
    lines.push("The wizard can't install anything for these agents itself. Do the steps above instead.");
  }
  lines.push("", "Nothing was installed.");
  return lines.join("\n");
}
