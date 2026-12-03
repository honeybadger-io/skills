// When a coding agent runs the wizard: how to tell, which flags it needs, and what to tell it at the end.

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
  // Proposed for any agent (agentsmd/agents.md#136); Pi and OpenCode set it. Claude Code sets it without
  // documenting where, so like CLAUDECODE it counts only without a terminal.
  { id: undefined, test: (env, tty) => Boolean(env.AI_AGENT) && !tty },
];

/** Every variable in SIGNS, for tests that clear them. */
export const AGENT_SIGNS = ["CLAUDECODE", "CLAUDE_CODE_CHILD_SESSION", "CODEX_THREAD_ID", "CODEX_CI", "CURSOR_AGENT",
  "OPENCODE", "GEMINI_CLI", "COPILOT_CLI", "COPILOT_AGENT_SESSION_ID", "AGENT", "PI_CODING_AGENT", "AI_AGENT"];

/**
 * The coding agent running the wizard, as { id } (id undefined if the agent is unknown), or undefined if none
 * is. tty is whether stdin is a terminal.
 */
export function detectAgent(env = process.env, tty = Boolean(process.stdin.isTTY)) {
  const sign = SIGNS.find((sign) => sign.test(env, tty));
  return sign && { id: sign.id };
}

/**
 * The flags a run without anyone to answer questions needs but wasn't given. An agent run needs all four: the
 * user has to choose them, so the agent should ask rather than take defaults. A dry run asks nothing, so an
 * agent's needs no --yes. Any other run that can't ask, with --yes or without a terminal, needs the region,
 * since a wrong one is costly. Without a terminal it needs --yes too.
 */
export function missingFlags({ agents = [], region, scope, yes, dryRun }, { agent, tty }) {
  if (agent) {
    return [
      ...(agents.length > 0 ? [] : ["agent"]),
      ...(region ? [] : ["region"]),
      ...(scope ? [] : ["scope"]),
      ...(yes || dryRun ? [] : ["yes"]),
    ];
  }
  return [...(region || (tty && !yes) ? [] : ["region"]), ...(yes || tty ? [] : ["yes"])];
}

/**
 * The error for missing flags. agent is detectAgent's result, tty whether stdin is a terminal, and names maps
 * agent ids to names.
 */
export function missingFlagsMessage(missing, { agent, tty = false, ids, names }) {
  const lines = {
    agent: `  --agent <id>               The agents to set up: ${ids.join(", ")}.`,
    region: "  --region <us|eu>           The region of the user's Honeybadger account. Don't guess: EU accounts need eu.",
    scope: "  --scope <global|project>   global sets it up for all the user's projects. project sets it up for this repository only.",
    yes: "  --yes                      Confirms that nobody is at a terminal to answer questions.",
  };
  if (!agent && tty) {
    return "With --yes the wizard doesn't ask questions, so it needs your account's region. Run it again with --region us or --region eu.";
  }
  if (!agent) {
    return [
      "This setup has no terminal, so the wizard can't ask questions. Run it again with these flags:",
      ...missing.map((flag) => lines[flag]),
      "For example: npx -y @honeybadger-io/wizard@latest --region <us|eu> --yes",
    ].join("\n");
  }
  const who = agent.id ? names[agent.id] : "A coding agent";
  return [
    `${who} started this setup, so the wizard can't ask questions. Ask the user, then run it again with these flags:`,
    ...missing.map((flag) => lines[flag]),
    `For example: npx -y @honeybadger-io/wizard@latest --agent ${agent.id ?? "<id>"} --region <us|eu> --scope global --yes`,
  ].join("\n");
}

/**
 * What an agent that ran the wizard should do next. agents is a list of the agents set up, dir is where to start
 * the new session (a path, or undefined for this directory), pending is true if steps were left for the user,
 * and logins are the lines for agents whose MCP login the user starts themselves.
 */
export function nextSteps({ agents, project, region, dir, pending, prompt, logins = [] }) {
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
    "- To set up Honeybadger in this app now, follow https://docs.honeybadger.io/agent-setup.md.",
    `- Or${pending ? ", once the steps above are done," : ""} ask the user to start a new session in ${dir ?? "this directory"} and enter: "${prompt}"`,
    "- The first time a session uses the MCP server, the user logs in to Honeybadger in their browser.",
    ...logins.map((line) => `- ${line}`),
  ].join("\n");
}
