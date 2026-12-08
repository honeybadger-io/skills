// When a coding agent runs the wizard: how to tell, which flags it needs, and what to tell it at the end.

import { GUIDE, appLater, runMissing } from "./report.js";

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
  const idList = ids.map((id) => (id === "other" ? "other (an agent not listed)" : id));
  // A detected agent is told to ask the user in the message's first line. Another caller is told here.
  const asks = !agent && !tty;
  const lines = {
    agent: flagLine("--agent <id>", [
      "The agent to set up. Repeat the flag for more than one.",
      `IDs: ${new Intl.ListFormat("en", { type: "disjunction" }).format(idList)}.`,
    ]),
    region: flagLine("--region <us|eu>", [`The Honeybadger account's region. Don't guess: ${asks ? "ask the user. " : ""}EU accounts need eu.`]),
    scope: flagLine("--scope <global|project>",
      [`global sets it up for all projects. project sets it up for this project only.${asks ? " If a user is setting this up, ask them." : ""}`]),
  };
  const flags = missing.length === 1 ? "this flag" : "these flags";
  const agents = given.agents?.length > 0 ? given.agents.map((id) => `--agent ${id}`) : missing.includes("agent") ? ["--agent <id>"] : [];
  const example = [...agents, `--region ${given.region ?? "<us|eu>"}`, `--scope ${given.scope ?? "<global|project>"}`,
    ...(noInput ? ["--no-input"] : []), ...(yes ? ["--yes"] : [])].join(" ");
  // Blank lines between the parts, so the message is easy to scan
  const layout = (head, plan = []) => [
    ...head, "", ...missing.map((flag) => lines[flag]), ...(plan.length > 0 ? ["", ...plan] : []),
    "", "For example:", `  npx -y @honeybadger-io/wizard@latest ${example}`,
  ].join("\n");
  if (!agent && tty) return layout([`--yes needs ${flags}:`]);
  // An agent, or a run with --no-input, should show the user the plan, so it isn't told how to skip it
  const plan = yes ? [] : ["The wizard then prints a plan and installs nothing.",
    ...(agent || noInput ? [] : ["Add --yes only when nobody needs to approve the plan, as in CI."])];
  if (!agent && (noInput || ci)) return layout([noInput ? `--no-input needs ${flags}:` : `In CI, the wizard needs ${flags}:`], plan);
  if (!agent) return layout([`There's no terminal. Run the wizard again with ${flags}:`], plan);
  const found = agent.ids?.length > 1
    ? [`The wizard found signs of ${agent.ids.length === 2 ? "both " : ""}${new Intl.ListFormat("en").format(agent.ids.map((id) => names[id]))}.`]
    : [];
  // The agent knows its own ID, so it asks the user only for the choices that are theirs
  const choices = missing.filter((flag) => flag !== "agent").map((flag) => `--${flag}`);
  const head = !missing.includes("agent")
    ? `${agent.id ? names[agent.id] : "A coding agent"} is running the wizard. Ask the user, then run it again with ${flags}:`
    : choices.length === 0
      ? "The wizard can't tell which agent is running it. Run it again with --agent set to your agent's ID."
      : `The wizard can't tell which agent is running it. Ask the user for ${choices.join(" and ")}, ` +
        "then run it again with these flags, with --agent set to your agent's ID:";
  return layout([...found, head], plan);
}

// The column the flag descriptions start at, and the width they wrap to
const DESCRIPTION = 29;
const WIDTH = 90;

/** A flag and its description, each paragraph wrapped to WIDTH with its lines lined up under the description. */
function flagLine(flag, paragraphs) {
  const wrapped = paragraphs.flatMap((text) => {
    const rows = [""];
    for (const word of text.split(" ")) {
      const row = rows.at(-1);
      if (row && DESCRIPTION + row.length + 1 + word.length > WIDTH) rows.push(word);
      else rows[rows.length - 1] = row ? `${row} ${word}` : word;
    }
    return rows;
  });
  return wrapped.map((row, i) => (i === 0 ? `  ${flag}`.padEnd(DESCRIPTION) : " ".repeat(DESCRIPTION)) + row).join("\n");
}

/**
 * What an agent that ran the wizard should do next. agents is a list of the agents set up, session names them for
 * "a new ... session", dir is where to start the new session, pending is true if steps were left for the user,
 * missing are the agents whose CLI is missing when the wizard installed nothing itself, logins is loginItems'
 * result: how the user logs in to Honeybadger in each agent, addToApp is false when Honeybadger isn't added to this app next
 * (--tools-only, or not an app directory), and toolsOnly is true with --tools-only.
 */
export function nextSteps({ agents, session = "agent", project, region, dir, pending, missing = [], prompt, logins = { own: false, items: [] }, addToApp = true, toolsOnly = false }) {
  // With no agent that has its own login step, one line about the browser. Otherwise one sub-item per agent.
  const login = !logins.own
    ? ["- Tell the user that the first time their agent uses the Honeybadger MCP server, it asks them to log in to Honeybadger in their browser."]
    : logins.items.length === 1
      ? [`- Tell the user how to log in to Honeybadger in ${logins.items[0][0]}: ${logins.items[0][1]}.`]
      : ["- Tell the user how to log in to Honeybadger in each agent:", ...logins.items.map(([who, how]) => `  - ${who}: ${how}.`)];
  const where = `for ${agents}, for ${project ? "this project" : "all projects"}, in the ${region.toUpperCase()} region`;
  const start = `ask the user to start a new ${session} session in ${dir} and enter: "${prompt}"`;
  // With nothing installed, what's left is the commands for the missing CLIs
  const left = missing.length > 0 ? "commands" : "steps";
  // The skill needs a new session, after a finished install. Only with steps left does the guide help now.
  const app = addToApp && pending
    ? [
        `- If the user wants Honeybadger added to this app now, follow ${GUIDE}.`,
        `- Or, once the ${left} above are done, ${start}`,
      ]
    : addToApp
      ? [`- To add Honeybadger to this app, ${start}`]
      // With --tools-only the user asked for only the skills and MCP server, so there's nothing more to say
      : toolsOnly ? [] : [`- ${appLater({ project, pending })}`];
  if (!pending) {
    return [
      `Honeybadger's skills and MCP server are installed ${where}.`,
      "",
      "Next steps:",
      `- Tell the user that Honeybadger's skills and MCP server are installed, and that they load in a new ${session} session, not this one.`,
      "- Don't try to use the skills or MCP server in this session.",
      ...login,
      ...app,
    ].join("\n");
  }
  const scope = `${project ? "this project" : "all projects"}, ${region.toUpperCase()} region`;
  return [
    // Steps left for the user can be the whole install (an agent whose CLI isn't on PATH), so it isn't called done.
    missing.length > 0
      ? `Honeybadger isn't set up for ${agents} yet (${scope}). The wizard couldn't run the commands above.`
      : `Honeybadger's setup ${where} isn't finished: the wizard didn't do the steps printed above.`,
    "",
    "Next steps:",
    // With nothing installed, the steps are the install commands. Otherwise some open a browser login or need the
    // user's agreement, so the agent shouldn't run those.
    missing.length > 0
      ? `- Show the user the commands above. ${runMissing(missing, { named: true })}`
      : "- Show those steps to the user. Run one yourself only if it needs no login or other input from the user.",
    // With nothing installed, there's nothing new for a session to load
    ...(missing.length > 0 ? [] : ["- New skills and MCP servers usually load only in a new session, so assume this session doesn't have them."]),
    ...app,
    ...login,
  ].join("\n");
}
