// When a coding agent runs the wizard: how to tell, which flags it needs, and what to tell it at the end.

import { GUIDE } from "./report.js";

/**
 * Variables coding agents set in the commands they run, with where each is documented. Agents that run commands
 * in a terminal (Codex) are found by these alone, so the wizard doesn't wait on a prompt there.
 */
const SIGNS = [
  // code.claude.com/docs/en/env-vars. CLAUDECODE is also set in the terminals of Claude Code's IDE extensions,
  // where a person may be typing, so it counts only without a terminal.
  { id: "claude", test: (env, tty) => env.CLAUDE_CODE_CHILD_SESSION === "1" || (env.CLAUDECODE === "1" && !tty) },
  // openai/codex: codex-rs/protocol/src/shell_environment.rs, core/src/unified_exec/process_manager.rs
  { id: "codex", test: (env) => Boolean(env.CODEX_THREAD_ID) || env.CODEX_CI === "1" },
  // cursor.com/docs/agent/tools/terminal
  { id: "cursor", test: (env) => Boolean(env.CURSOR_AGENT) },
  // anomalyco/opencode: packages/core/src/tool/plugin/shell.ts
  { id: "opencode", test: (env) => env.OPENCODE === "1" },
  // google-gemini/gemini-cli: docs/tools/shell.md
  { id: "gemini", test: (env) => env.GEMINI_CLI === "1" },
  // github/copilot-cli: changelog.md, 0.0.421 and 1.0.29
  { id: "copilot", test: (env) => env.COPILOT_CLI === "1" || Boolean(env.COPILOT_AGENT_SESSION_ID) },
  // ampcode.com/docs/orbs/optimizing
  { id: "amp", test: (env) => env.AGENT === "amp" },
  // earendil-works/pi: packages/coding-agent/src/cli/setup.ts
  { id: "pi", test: (env) => env.PI_CODING_AGENT === "true" },
  // Observed in agy's commands (it also sets ANTIGRAVITY_CONVERSATION_ID); not documented. agy runs commands in a
  // terminal, so like Codex it counts with one.
  { id: "antigravity", test: (env) => Boolean(env.ANTIGRAVITY_AGENT) },
  // Proposed for any agent (agentsmd/agents.md#136); Pi and OpenCode set it. Claude Code sets it without
  // documenting where, so like CLAUDECODE it counts only without a terminal.
  { id: undefined, test: (env, tty) => Boolean(env.AI_AGENT) && !tty },
];

/** Every variable in SIGNS, for tests that clear them. */
export const AGENT_SIGNS = ["CLAUDECODE", "CLAUDE_CODE_CHILD_SESSION", "CODEX_THREAD_ID", "CODEX_CI", "CURSOR_AGENT",
  "OPENCODE", "GEMINI_CLI", "COPILOT_CLI", "COPILOT_AGENT_SESSION_ID", "AGENT", "PI_CODING_AGENT", "ANTIGRAVITY_AGENT", "AI_AGENT"];

/**
 * The coding agent running the wizard, or undefined if none is. ids are the known agents whose signs matched, and
 * id is the one agent, or undefined if the agent is unknown (only AI_AGENT) or more than one matched. Codex started
 * from Claude Code, for example, matches both. tty is whether stdin is a terminal.
 */
export function detectAgent(env = process.env, tty = Boolean(process.stdin.isTTY)) {
  const matched = SIGNS.filter((sign) => sign.test(env, tty));
  if (matched.length === 0) return undefined;
  const ids = [...new Set(matched.map((sign) => sign.id).filter(Boolean))];
  return { id: ids.length === 1 ? ids[0] : undefined, ids };
}

/**
 * The flags a run that can't ask questions needs but wasn't given. A run can't ask without a terminal, with --yes,
 * or when an agent started it. Then it needs --region and --scope, which the user has to choose, and --agent unless
 * it knows the agent running it. A person at a terminal is asked instead.
 */
export function missingFlags({ agents = [], region, scope, yes }, { agent, tty }) {
  if (tty && !agent && !yes) return [];
  return [
    ...(agents.length > 0 || agent?.id ? [] : ["agent"]),
    ...(region ? [] : ["region"]),
    ...(scope ? [] : ["scope"]),
  ];
}

/**
 * The error for missing flags. agent is detectAgent's result, tty whether the wizard may ask (a terminal, without
 * --no-input, not in CI), yes, noInput and ci whether --yes or --no-input was given or CI is set, given the flags that
 * were (agents, region, scope), for the example, and names maps agent ids to names.
 */
export function missingFlagsMessage(missing, { agent, tty = false, yes = false, noInput = false, ci = false, given = {}, ids, names }) {
  const lines = {
    agent: `  --agent <id>               The agent to set up. Repeat it to set up more than one: ${ids.join(", ")}.`,
    region: "  --region <us|eu>           The Honeybadger account's region. Don't guess: EU accounts need eu.",
    scope: "  --scope <global|project>   global sets it up for all projects. project sets it up for this project only.",
  };
  const flags = missing.length === 1 ? "this flag" : "these flags";
  const agents = given.agents?.length > 0 ? given.agents.map((id) => `--agent ${id}`) : missing.includes("agent") ? ["--agent <id>"] : [];
  const example = [...agents, `--region ${given.region ?? "<us|eu>"}`, `--scope ${given.scope ?? "<global|project>"}`,
    ...(noInput ? ["--no-input"] : []), ...(yes ? ["--yes"] : [])].join(" ");
  const list = missing.map((flag) => lines[flag]);
  if (!agent && tty) {
    return [`With --yes the wizard doesn't ask questions, so it needs ${flags}:`, ...list,
      `For example: npx -y @honeybadger-io/wizard@latest ${example}`].join("\n");
  }
  const plan = yes ? [] : [`The wizard then prints a plan and installs nothing.${agent ? "" : ` To install without a plan, ${noInput || ci ? "" : "as in CI, "}add --yes.`}`];
  if (!agent && (noInput || ci)) {
    const why = noInput ? "With --no-input the wizard doesn't ask questions" : "In CI the wizard doesn't ask questions";
    return [`${why}. Run it again with ${flags}:`, ...list, ...plan,
      `For example: npx -y @honeybadger-io/wizard@latest ${example}`].join("\n");
  }
  if (!agent) {
    return [`There's no terminal, so the wizard can't ask questions. Run it again with ${flags}:`, ...list, ...plan,
      `For example: npx -y @honeybadger-io/wizard@latest ${example}`].join("\n");
  }
  const found = agent.ids?.length > 1
    ? [`The wizard found signs of ${agent.ids.length === 2 ? "both " : ""}${new Intl.ListFormat("en").format(agent.ids.map((id) => names[id]))}.`]
    : [];
  // The agent knows its own ID, so it asks the user only for the choices that are theirs
  const choices = missing.filter((flag) => flag !== "agent").map((flag) => `--${flag}`);
  const head = !missing.includes("agent")
    ? `${agent.id ? names[agent.id] : "A coding agent"} started the wizard, so it can't ask questions. Ask the user, then run it again with ${flags}:`
    : choices.length === 0
      ? "The wizard can't tell which agent is running it. Run it again with --agent set to your ID."
      : `The wizard can't tell which agent is running it, and it can't ask questions. Ask the user for ${choices.join(" and ")}, ` +
        "then run it again with these flags, with --agent set to your ID:";
  return [
    ...found,
    head,
    ...list, ...plan,
    `For example: npx -y @honeybadger-io/wizard@latest ${example}`,
  ].join("\n");
}

/**
 * What an agent that ran the wizard should do next. agents is a list of the agents set up, dir is where to start
 * the new session (a path, or undefined for this directory), pending is true if steps were left for the user,
 * logins are the lines for agents whose MCP login the user starts themselves, and addToApp is false when Honeybadger
 * isn't added to this app next (--tools-only, or not an app directory).
 */
export function nextSteps({ agents, project, region, dir, pending, prompt, logins = [], addToApp = true }) {
  const where = `for ${agents}, for ${project ? "this project" : "all projects"}, in the ${region.toUpperCase()} region`;
  return [
    // Steps left for the user can be the whole install (an agent whose CLI isn't on PATH), so it isn't called done.
    pending
      ? `Honeybadger's setup ${where} isn't finished: the wizard didn't do the steps printed above.`
      : `Honeybadger's skills and MCP server are installed ${where}.`,
    "",
    "Next steps:",
    // Some of those steps open a browser login or need the user's agreement, so the agent shouldn't run those.
    ...(pending ? ["- Show those steps to the user. Run one yourself only if it needs no login or other input from the user."] : []),
    "- New skills and MCP servers usually load only in a new session, so assume this session doesn't have them.",
    ...(addToApp
      ? [
          `- To add Honeybadger to this app now, follow ${GUIDE}.`,
          `- Or${pending ? ", once the steps above are done," : ""} ask the user to start a new session in ${dir ?? "this directory"} and enter: "${prompt}"`,
        ]
      : [`- To add Honeybadger to an app later, follow ${GUIDE} in that app's directory.`]),
    "- The first time a session uses the MCP server, the user logs in to Honeybadger in their browser.",
    ...logins.map((line) => `- ${line}`),
  ].join("\n");
}
