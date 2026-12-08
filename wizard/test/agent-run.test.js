import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { AGENTS, prompt } from "../src/agents.js";
import { describe, planText, summaryExtras, thenLine, userSteps } from "../src/report.js";
import { AGENT_SIGNS, detectAgent, missingFlags, missingFlagsMessage, nextSteps } from "../src/agent-run.js";

const tmp = () => mkdtempSync(join(tmpdir(), "hb-wizard-"));
const wizard = fileURLToPath(new URL("../bin/wizard.js", import.meta.url));
const ids = AGENTS.map((agent) => agent.id);
const names = Object.fromEntries(AGENTS.map((agent) => [agent.id, agent.name]));

// Tests may run inside an agent or in CI, so the wizard runs without the variables it reads. A test that needs
// one sets it.
const WIZARD_ENV = [...AGENT_SIGNS, "CI", "HONEYBADGER_WIZARD_MARKETPLACE"];
const clean = (env = process.env) => Object.fromEntries(Object.entries(env).filter(([key]) => !WIZARD_ENV.includes(key)));

/**
 * A PATH with node and git and no agent CLIs, so a run can't find and change the real setup of an agent installed
 * here. On Windows, where the tests that install anything are skipped, it's the real PATH.
 */
function toolsPath() {
  if (process.platform === "win32") return process.env.PATH;
  const dir = tmp();
  symlinkSync(process.execPath, join(dir, "node"));
  const git = process.env.PATH.split(delimiter).map((d) => join(d, "git")).find((file) => existsSync(file));
  if (git) symlinkSync(git, join(dir, "git"));
  return dir;
}

/** Runs the wizard without a terminal, in a throwaway home and git repo. path holds stand-in CLIs. */
function run(args, { env = {}, path, app = true, home = tmp() } = {}) {
  const cwd = join(home, "app");
  mkdirSync(cwd);
  spawnSync("git", ["init", "-q"], { cwd });
  if (app) writeFileSync(join(cwd, "package.json"), "{}");
  const tools = toolsPath();
  const result = spawnSync(process.execPath, [wizard, ...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 60_000,
    env: {
      ...clean(),
      // Every agent's config in the throwaway home, including those set by their own variables
      HOME: home, USERPROFILE: home, CODEX_HOME: join(home, ".codex"), CLAUDE_CONFIG_DIR: join(home, ".claude"),
      COPILOT_HOME: join(home, ".copilot"), XDG_CONFIG_HOME: join(home, ".config"), XDG_DATA_HOME: join(home, ".local", "share"),
      XDG_CACHE_HOME: join(home, ".cache"),
      PATH: path ? `${path}${delimiter}${tools}` : tools,
      ...env,
    },
  });
  return { ...result, home, out: result.stdout + result.stderr };
}

test("detectAgent finds each agent by the variables it sets in its commands", () => {
  const cases = [
    [{ CLAUDE_CODE_CHILD_SESSION: "1" }, "claude"],
    [{ CLAUDECODE: "1" }, "claude"],
    [{ CODEX_THREAD_ID: "019a-thread" }, "codex"],
    [{ CODEX_CI: "1" }, "codex"],
    [{ CURSOR_AGENT: "1" }, "cursor"],
    [{ OPENCODE: "1" }, "opencode"],
    [{ GEMINI_CLI: "1" }, "gemini"],
    [{ COPILOT_CLI: "1" }, "copilot"],
    [{ COPILOT_AGENT_SESSION_ID: "abc" }, "copilot"],
    [{ AGENT: "amp" }, "amp"],
    [{ PI_CODING_AGENT: "true" }, "pi"],
    [{ ANTIGRAVITY_AGENT: "1" }, "antigravity"],
  ];
  for (const [env, id] of cases) assert.deepEqual(detectAgent(env, false), { id, ids: [id] }, JSON.stringify(env));
  // AGENT_SIGNS, which tests clear, covers every variable
  for (const [env] of cases) for (const key of Object.keys(env)) assert.ok(AGENT_SIGNS.includes(key), key);
  assert.deepEqual(detectAgent({ AI_AGENT: "someagent" }, false), { id: undefined, ids: [] });
  assert.equal(detectAgent({}, false), undefined);
  assert.equal(detectAgent({ AGENT: "1", CODEX_CI: "0", GEMINI_CLI: "", PI_CODING_AGENT: "1" }, false), undefined);
});

test("detectAgent counts CLAUDECODE and AI_AGENT only without a terminal, and the others with one too", () => {
  // IDE extensions set CLAUDECODE in terminals where a person types
  assert.equal(detectAgent({ CLAUDECODE: "1" }, true), undefined);
  assert.equal(detectAgent({ AI_AGENT: "claude-code_2-1-332_agent" }, true), undefined);
  assert.deepEqual(detectAgent({ CLAUDECODE: "1", CLAUDE_CODE_CHILD_SESSION: "1" }, true), { id: "claude", ids: ["claude"] });
  // Codex runs commands in a terminal
  assert.deepEqual(detectAgent({ CODEX_CI: "1", CODEX_THREAD_ID: "x" }, true), { id: "codex", ids: ["codex"] });
  assert.deepEqual(detectAgent({ GEMINI_CLI: "1" }, true), { id: "gemini", ids: ["gemini"] });
  // agy runs commands in a terminal too
  assert.deepEqual(detectAgent({ ANTIGRAVITY_AGENT: "1" }, true), { id: "antigravity", ids: ["antigravity"] });
  // Codex started from Claude Code has signs of both, so neither is assumed
  assert.deepEqual(detectAgent({ CLAUDECODE: "1", CODEX_THREAD_ID: "x" }, false), { id: undefined, ids: ["claude", "codex"] });
  // AI_AGENT beside a known agent's sign is that agent
  assert.deepEqual(detectAgent({ AI_AGENT: "x", OPENCODE: "1" }, false), { id: "opencode", ids: ["opencode"] });
});

test("missingFlags: a run that can't ask needs --region and --scope, and --agent unless it knows the agent", () => {
  const claude = { id: "claude", ids: ["claude"] };
  assert.deepEqual(missingFlags({}, { agent: claude, tty: false }), ["region", "scope"]);
  assert.deepEqual(missingFlags({}, { agent: claude, tty: true }), ["region", "scope"]);
  assert.deepEqual(missingFlags({ region: "eu", scope: "project" }, { agent: claude, tty: false }), []);
  assert.deepEqual(missingFlags({ region: "eu", scope: "project", yes: true }, { agent: claude, tty: false }), []);
  // An unknown agent, or more than one, needs --agent
  assert.deepEqual(missingFlags({ region: "eu", scope: "global" }, { agent: { id: undefined, ids: [] }, tty: false }), ["agent"]);
  assert.deepEqual(missingFlags({ region: "eu", scope: "global" }, { agent: { id: undefined, ids: ["claude", "codex"] }, tty: false }), ["agent"]);
  assert.deepEqual(missingFlags({ agents: ["codex"], region: "eu", scope: "global" }, { agent: { id: undefined, ids: [] }, tty: false }), []);
  // No agent: the same flags without a terminal or with --yes
  assert.deepEqual(missingFlags({}, { tty: false }), ["agent", "region", "scope"]);
  assert.deepEqual(missingFlags({ yes: true }, { tty: false }), ["agent", "region", "scope"]);
  assert.deepEqual(missingFlags({ agents: ["other"], region: "us", scope: "global" }, { tty: false }), []);
  assert.deepEqual(missingFlags({ yes: true }, { tty: true }), ["agent", "region", "scope"]);
  // A person at a terminal is asked, in a dry run too
  assert.deepEqual(missingFlags({}, { tty: true }), []);
  assert.deepEqual(missingFlags({ dryRun: true }, { tty: true }), []);
});

test("missingFlagsMessage names the agent and lists only the missing flags", () => {
  const message = missingFlagsMessage(["region", "scope"], { agent: { id: "codex", ids: ["codex"] }, ids, names });
  assert.match(message, /^Codex is running the wizard\. Ask the user, then run it again with these flags:/);
  // A detected agent is told to ask the user in the first line, so the flags don't repeat it
  // Descriptions wrap, so join their lines to check them
  assert.match(message.replace(/\n {29}/g, " "), /--region <us\|eu> .*Don't guess: EU accounts need eu\./);
  assert.doesNotMatch(message, /ask them|ask the user\./);
  assert.match(message, /--scope <global\|project>/);
  assert.doesNotMatch(message, /--agent <id>|--yes|found signs/);
  assert.match(message, /\n\nThe wizard then prints a plan and installs nothing\.\n\nFor example:\n/);
  assert.match(message, /For example:\n  npx -y @honeybadger-io\/wizard@latest --region <us\|eu> --scope <global\|project>$/);

  const one = missingFlagsMessage(["scope"], { agent: { id: "codex", ids: ["codex"] }, ids, names });
  assert.match(one, /run it again with this flag:/);

  const unknown = missingFlagsMessage(["agent"], { agent: { id: undefined, ids: [] }, ids, names });
  // The agent knows its own ID, so it isn't told to ask the user
  assert.match(unknown, /^The wizard can't tell which agent is running it\. Run it again with --agent set to your agent's ID\.\n/);
  assert.doesNotMatch(unknown, /Ask the user/);
  assert.match(unknown, /--agent <id> {15}The agent to set up\. Repeat the flag for more than one\.\n {29}IDs: claude, codex, /);
  assert.match(unknown, /pi, or other \(an agent not listed\)\.\n/);
  assert.match(unknown, /--agent <id> --region <us\|eu> --scope <global\|project>$/);
  assert.doesNotMatch(unknown, /found signs/);

  const two = missingFlagsMessage(["agent"], { agent: { id: undefined, ids: ["claude", "codex"] }, ids, names });
  assert.equal(two.split("\n")[0], "The wizard found signs of both Claude Code and Codex.");
  assert.match(two.split("\n")[1], /^The wizard can't tell which agent is running it\./);

  // With --region or --scope missing too, it asks the user for those only
  const mixed = missingFlagsMessage(["agent", "region"], { agent: { id: undefined, ids: [] }, given: { scope: "global" }, ids, names });
  assert.equal(mixed.split("\n")[0], "The wizard can't tell which agent is running it. " +
    "Ask the user for --region, then run it again with these flags, with --agent set to your agent's ID:");
  // An unknown agent that gave --agent is asked about the rest as before
  const named = missingFlagsMessage(["region"], { agent: { id: undefined, ids: [] }, given: { agents: ["codex"], scope: "global" }, ids, names });
  assert.match(named, /^A coding agent is running the wizard\. Ask the user, then run it again with this flag:/);

  // The example keeps the values already given
  const given = missingFlagsMessage(["region", "scope"], { agent: { id: undefined, ids: [] }, given: { agents: ["gemini", "codex"] }, ids, names });
  assert.match(given, /For example:\n  npx -y @honeybadger-io\/wizard@latest --agent gemini --agent codex --region <us\|eu> --scope <global\|project>$/);
  const region = missingFlagsMessage(["scope"], { agent: { id: "claude", ids: ["claude"] }, given: { region: "eu" }, ids, names });
  assert.match(region, /For example:\n  npx -y @honeybadger-io\/wizard@latest --region eu --scope <global\|project>$/);

  // With --yes there's no plan, and the example keeps --yes
  const approved = missingFlagsMessage(["region"], { agent: { id: "claude", ids: ["claude"] }, yes: true, ids, names });
  assert.doesNotMatch(approved, /prints a plan/);
  assert.match(approved, /--scope <global\|project> --yes$/);

  // Without an agent: blank lines between the parts, descriptions wrapped under 90 columns, and the flags say to ask
  const script = missingFlagsMessage(["agent", "region", "scope"], { ids, names });
  assert.equal(script, [
    "There's no terminal. Run the wizard again with these flags:",
    "",
    "  --agent <id>               The agent to set up. Repeat the flag for more than one.",
    "                             IDs: claude, codex, cursor, opencode, gemini, antigravity,",
    "                             copilot, amp, pi, or other (an agent not listed).",
    "  --region <us|eu>           The Honeybadger account's region. Don't guess: ask the user.",
    "                             EU accounts need eu.",
    "  --scope <global|project>   global sets it up for all projects. project sets it up for",
    "                             this project only. If a user is setting this up, ask them.",
    "",
    "The wizard then prints a plan and installs nothing.",
    "Add --yes only when nobody needs to approve the plan, as in CI.",
    "",
    "For example:",
    "  npx -y @honeybadger-io/wizard@latest --agent <id> --region <us|eu> --scope <global|project>",
  ].join("\n"));
  for (const line of script.split("\n")) assert.ok(line.length <= 93, line);
  assert.match(script, /For example:\n  npx -y @honeybadger-io\/wizard@latest --agent <id> --region <us\|eu> --scope <global\|project>$/);

  const noInput = missingFlagsMessage(["agent"], { noInput: true, given: { region: "eu", scope: "global" }, ids, names });
  assert.match(noInput, /^--no-input needs this flag:\n\n  --agent <id> /);
  // --no-input: the plan is for the user to approve, so there's no hint to skip it
  assert.match(noInput, /\n\nThe wizard then prints a plan and installs nothing\.\n\n/);
  assert.match(noInput, /For example:\n  npx -y @honeybadger-io\/wizard@latest --agent <id> --region eu --scope global --no-input$/);
  const ci = missingFlagsMessage(["agent", "region", "scope"], { ci: true, ids, names });
  assert.match(ci, /^In CI, the wizard needs these flags:/);
  assert.match(ci, /\nThe wizard then prints a plan and installs nothing\.\nAdd --yes only when nobody needs to approve the plan, as in CI\.\n/);
  assert.match(ci, /--scope <global\|project>$/);

  const person = missingFlagsMessage(["region", "scope"], { tty: true, yes: true, ids, names });
  assert.match(person, /^--yes needs these flags:\n\n/);
  // A person reads it, so the flags don't say to ask the user
  assert.doesNotMatch(person, /ask the user|ask them/);
  assert.match(person, /For example:\n  npx -y @honeybadger-io\/wizard@latest --region <us\|eu> --scope <global\|project> --yes$/);
});

test("nextSteps tells the agent what was installed and what to do next", () => {
  const text = nextSteps({ agents: "Claude Code", session: "Claude Code", project: false, region: "eu", dir: "/app", pending: false, prompt: prompt("eu") });
  assert.deepEqual(text.split("\n"), [
    "Honeybadger's skills and MCP server are installed for Claude Code, for all projects, in the EU region.",
    "",
    "Next steps:",
    "- Tell the user that Honeybadger's skills and MCP server are installed, and that they load in a new Claude Code session, not this one.",
    "- Don't try to use the skills or MCP server in this session.",
    "- Tell the user that the first time their agent uses the Honeybadger MCP server, it asks them to log in to Honeybadger in their browser.",
    // A finished install: the skill in a new session of the named agent, in the named directory, and no guide
    `- To add Honeybadger to this app, ask the user to start a new Claude Code session in /app and enter: "${prompt("eu")}"`,
  ]);
  // Agents with their own login step: one sub-item per agent
  const logins = { own: true, items: [["Pi", "run the command shown above"], ["Antigravity CLI", "type /mcp, select honeybadger and choose Authenticate"],
    ["Claude Code", "it asks the user to log in in their browser the first time it uses the MCP server"]] };
  const grouped = nextSteps({ agents: "Claude Code", session: "agent", project: false, region: "eu", dir: "/app", pending: false, prompt: prompt("eu"), logins });
  assert.ok(grouped.includes([
    "- Tell the user how to log in to Honeybadger in each agent:",
    "  - Pi: run the command shown above.",
    "  - Antigravity CLI: type /mcp, select honeybadger and choose Authenticate.",
    "  - Claude Code: it asks the user to log in in their browser the first time it uses the MCP server.",
  ].join("\n")), grouped);
  const one = nextSteps({ agents: "Antigravity CLI", project: false, region: "eu", dir: "/app", pending: false, prompt: prompt("eu"),
    logins: { own: true, items: [logins.items[1]] } });
  assert.match(one, /\n- Tell the user how to log in to Honeybadger in Antigravity CLI: type \/mcp, select honeybadger and choose Authenticate\.\n/);

  const project = nextSteps({ agents: "Codex and Pi", project: true, region: "us", dir: "/home/me/app", pending: true, prompt: prompt("us") });
  // Steps left for the user: the setup isn't called installed
  assert.equal(project.split("\n")[0],
    "Honeybadger's setup for Codex and Pi, for this project, in the US region isn't finished: the wizard didn't do the steps printed above.");
  assert.equal(project.split("\n")[3],
    "- Show those steps to the user. Run one yourself only if it needs no login or other input from the user.");
  assert.match(project, /usually load only in a new session, so assume this session doesn't have them\./);
  assert.doesNotMatch(project, /are installed|Tell the user that Honeybadger/);
  // Steps left: the guide works now, or the skill once they're done
  assert.ok(project.includes("- If the user wants Honeybadger added to this app now, follow https://docs.honeybadger.io/app-setup.md."));
  assert.match(project, /- Or, once the steps above are done, ask the user to start a new agent session in \/home\/me\/app and enter/);
  assert.match(project, /\n- Tell the user that the first time their agent uses the Honeybadger MCP server, it asks them to log in/);

  // Nothing installed (the agent's CLI is missing): the commands are the install, and there's nothing new to load
  const claude = AGENTS.find((agent) => agent.id === "claude");
  const nothing = nextSteps({ agents: "Claude Code", session: "Claude Code", project: false, region: "us", dir: "/app", pending: true, missing: [claude], prompt: prompt("us") });
  assert.deepEqual(nothing.split("\n").slice(0, 6), [
    "Honeybadger isn't set up for Claude Code yet (all projects, US region). The wizard couldn't run the commands above.",
    "",
    "Next steps:",
    "- Show the user the commands above. They work only where `claude` is on the PATH. Run them yourself only if the user approves " +
      "and `claude` works in your shell. Don't install Claude Code to make them work.",
    "- If the user wants Honeybadger added to this app now, follow https://docs.honeybadger.io/app-setup.md.",
    `- Or, once the commands above are done, ask the user to start a new Claude Code session in /app and enter: "${prompt("us")}"`,
  ]);
  assert.doesNotMatch(nothing, /usually load only in a new session|Show those steps/);
  // --tools-only: nothing about adding Honeybadger to this app, now or later
  const nothingTools = nextSteps({ agents: "Claude Code", project: false, region: "us", dir: "/app", pending: true, missing: [claude], prompt: prompt("us"),
    addToApp: false, toolsOnly: true });
  assert.doesNotMatch(nothingTools, /app-setup\.md|- Or|To add Honeybadger|added to this app/);

  // Outside an app: one line for later instead
  const away = nextSteps({ agents: "Codex", project: false, region: "us", dir: "/a", pending: false, prompt: prompt("us"), addToApp: false });
  assert.ok(away.includes("- To add Honeybadger to an app later, the user can start a new session in that app's directory and use the honeybadger-get-started skill."));
  assert.doesNotMatch(away, /this app now|app-setup\.md/);
  // A project install covers only this directory, so the wizard runs again in the app
  const here = nextSteps({ agents: "Codex", project: true, region: "us", dir: "/a", pending: false, prompt: prompt("us"), addToApp: false });
  assert.ok(here.includes("- To add Honeybadger to an app, the user can run the wizard in that app's directory."));
  assert.doesNotMatch(here, /this app/);
  // --tools-only: the user asked for only the skills and MCP server, so nothing about adding Honeybadger
  const tools = nextSteps({ agents: "Codex", session: "Codex", project: false, region: "us", dir: "/a", pending: false, prompt: prompt("us"), addToApp: false, toolsOnly: true });
  assert.match(tools, /they load in a new Codex session, not this one\./);
  assert.doesNotMatch(tools, /To add Honeybadger/);
  const left = nextSteps({ agents: "Codex", project: false, region: "us", dir: "/a", pending: true, prompt: prompt("us"), addToApp: false });
  assert.ok(left.includes("- To add Honeybadger to an app later, once the steps above are done, the user can start a new session in that app's directory"));
  assert.doesNotMatch(left, /app-setup\.md/);
});

test("an agent missing flags gets them listed and exit 2, before anything runs", () => {
  const result = run([], { env: { CLAUDECODE: "1" } });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /^Claude Code is running the wizard\./);
  for (const flag of ["--region <us|eu>", "--scope <global|project>"]) assert.ok(result.stderr.includes(flag), flag);
  assert.doesNotMatch(result.stderr, /--agent <id>  /);
  assert.doesNotMatch(result.stdout, /Honeybadger setup/);
});

test("an agent's dry run with every flag set prints a plan and installs nothing", () => {
  // The docs guides used to run the wizard with these flags. Now https://docs.honeybadger.io/app-setup.md sends
  // agents to https://docs.honeybadger.io/connect-agent.md, which installs with each agent's own commands.
  const result = run(["--no-input", "--dry-run", "--tools-only", "--region", "us", "--scope", "global"], { env: { CLAUDECODE: "1" } });
  assert.equal(result.status, 0, result.out);
  assert.match(result.stdout, /^Honeybadger wizard \S+: what this run would do\n/);
  assert.match(result.stdout, /\nAgents: Claude Code, which is running the wizard\n/);
  // --tools-only: no Then: line
  assert.doesNotMatch(result.stdout, /Then:/);
  assert.match(result.stdout, /Nothing was installed\.\n$/);
  assert.ok(!existsSync(join(result.home, ".claude")), "changed Claude Code's config");
  assert.ok(!existsSync(join(result.home, ".agents")), "installed the skills");
});

test("an agent with a terminal, like Codex, can't be asked either", () => {
  // stdin isn't a terminal in tests, but Codex's sign counts either way: see detectAgent's tests
  const result = run(["--region", "us"], { env: { CODEX_THREAD_ID: "x" } });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /^Codex is running the wizard\./);
});

test("AI_AGENT alone, or two agents' signs, need --agent", () => {
  for (const env of [{ AI_AGENT: "x" }, { CLAUDECODE: "1", CODEX_THREAD_ID: "x" }]) {
    const result = run(["--region", "us", "--scope", "global"], { env });
    assert.equal(result.status, 2, JSON.stringify(env));
    assert.match(result.stderr, /^(The wizard found signs of both Claude Code and Codex\.\n)?The wizard can't tell which agent is running it\./);
    assert.match(result.stderr, /--agent <id>  /);
  }
});

test("without a terminal or an agent, --yes still needs --agent, --region and --scope", () => {
  const result = run(["--yes"]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /^There's no terminal/);
  for (const flag of ["--agent <id>", "--region <us|eu>", "--scope <global|project>"]) assert.ok(result.stderr.includes(flag), flag);
  assert.doesNotMatch(result.stderr, /prints a plan/);
});

test("without a terminal or --yes, a run prints the plan and installs nothing", () => {
  const result = run(["--agent", "other", "--region", "eu", "--scope", "global"]);
  assert.equal(result.status, 0, result.out);
  assert.equal(result.stderr, "");
  assert.match(result.stdout, /^Honeybadger wizard \d+\.\d+\.\d+\S*: what this run would do\n/);
  assert.match(result.stdout, /\nAgents: Other agent \(any agent that reads ~\/\.agents\/skills\)\nScope: all projects\nRegion: EU\n/);
  assert.match(result.stdout, /- Add the EU MCP server to your other agent:\n {6}\{/);
  // The Then: line describes what the user does: the plan's only instructions are in its last paragraph
  // The browser login happens in that session, so the Then line says it, after the prompt
  assert.match(result.stdout, /\nThen, to add Honeybadger to this app, the user starts a new agent session in \S*app and enters: "Use the honeybadger-get-started skill .* eu-mcp\.honeybadger\.io\." The first time that session uses the Honeybadger MCP server, it asks the user to log in to Honeybadger in their browser\.\n/);
  assert.doesNotMatch(result.stdout, /\n  - The first time/);
  assert.doesNotMatch(result.stdout, /app-setup\.md/);
  assert.match(result.stdout, /Nothing was installed\.\n$/);
  // No clack boxes or banner
  assert.doesNotMatch(result.stdout, /[│┌└◇]|Honeybadger setup/);
  assert.ok(!existsSync(join(result.home, ".agents")), "installed the skills");
});

test("the plan's install command pins this version and keeps every flag", () => {
  const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const result = run(["--agent", "cursor", "--agent", "opencode", "--region", "us", "--scope", "global", "--tools-only"]);
  assert.equal(result.status, 0, result.out);
  assert.match(result.stdout, new RegExp(`Show the user this plan\\. If they approve, run this in .*app:\\n  npx -y @honeybadger-io/wizard@${version.replaceAll(".", "\\.")} ` +
    "--agent cursor --agent opencode --region us --scope global --tools-only --yes\\n"));
  // --tools-only: the user's steps lead straight to the command
  assert.match(result.stdout, /\n  - Log in to Honeybadger in their browser when their agent first uses the MCP server\.\n\nShow the user this plan\./);
  assert.doesNotMatch(result.stdout, /Then:/);
});

test("a detected agent is the default --agent, and the plan says so", () => {
  const result = run(["--region", "us", "--scope", "global", "--dry-run", "--yes"], { env: { OPENCODE: "1" } });
  assert.equal(result.status, 0, result.out);
  assert.match(result.stdout, /\nAgents: OpenCode, which is running the wizard\n/);
  assert.match(result.stdout, /--agent opencode --region us --scope global --yes\n/);
  // --dry-run wins over --yes
  assert.match(result.stdout, /Nothing was installed\.\n$/);
  assert.ok(!existsSync(join(result.home, ".agents")), "installed the skills");
});

test("a plan the wizard can't install itself says why, and shows the commands and no wizard command", () => {
  // Claude Code isn't on the test PATH
  const result = run(["--region", "us", "--scope", "global"], { env: { CLAUDECODE: "1" } });
  assert.equal(result.status, 0, result.out);
  // The install commands, then the steps after installing: the login isn't an install step
  // The install commands, then the Then line, which says the browser login happens in that session
  assert.match(result.stdout, /\nTo install, the user needs to:\n  - Install the Honeybadger plugin in Claude Code by running:\n {6}claude plugin marketplace add .*\n.*\n\nThen, to add Honeybadger/);
  assert.doesNotMatch(result.stdout, /The wizard would run:|npx -y @honeybadger-io/);
  assert.match(result.stdout, /\nThe wizard can't find the `claude` command, so it can't install the plugin for Claude Code\. Show the user this plan\. There is no wizard command to run for this plan\. The commands above work only where `claude` is on the PATH\. Run them yourself only if the user approves and `claude` works in your shell\. Don't install Claude Code to make them work\.\n\nNothing was installed\.\n$/);
  // With --tools-only there's no Then line, so the browser login is under "After installing"
  const tools = run(["--region", "us", "--scope", "global", "--tools-only"], { env: { CLAUDECODE: "1" } });
  assert.match(tools.stdout, /\n {6}claude plugin install .*\n\nAfter installing, the user needs to:\n  - Start a new Claude Code session to load the skills and MCP server\.\n  - Log in to Honeybadger in their browser when their agent first uses/);
});

test("an agent's run that can install nothing says why, and that nothing loads yet", () => {
  const result = run(["--region", "us", "--scope", "global", "--yes"], { env: { CLAUDECODE: "1" } });
  assert.equal(result.status, 0, result.out);
  // The summary box wraps its lines
  assert.match(result.stdout.replace(/ *│\n│ +/g, " "), /The wizard can't install the plugin, because it can't find the `claude` command\. The user needs to run the commands below\./);
  assert.doesNotMatch(result.stdout, /The commands are shown after installing|Then/);
  assert.match(result.stdout, /\n└  Honeybadger isn't set up for Claude Code yet \(all projects, US region\)\. The wizard couldn't run the commands above\.\n/);
  assert.match(result.stdout, /\n- Show the user the commands above\. They work only where `claude` is on the PATH\./);
  assert.doesNotMatch(result.stdout, /usually load only in a new session/);
});

test("outside an app, the plan adds Honeybadger to nothing", () => {
  // run() makes a git repo. Without an app file it's not taken for an app: an agent can't ask the user, and a
  // person's default there is no.
  const result = run(["--agent", "other", "--region", "us", "--scope", "global"], { app: false });
  assert.equal(result.status, 0, result.out);
  assert.match(result.stdout, /Then: nothing else, because this doesn't look like an app directory\. To add Honeybadger to an app later/);
});

test("a project plan outside an app says it still writes the project's files", () => {
  const result = run(["--agent", "other", "--region", "us", "--scope", "project"], { app: false });
  assert.equal(result.status, 0, result.out);
  assert.match(result.stdout, /Notes:\n(.*\n)*  This doesn't look like an app directory\. The wizard found no package\.json, Gemfile or other app file in .*app, but will still write the project's files there\./);
  assert.match(result.stdout, /\nThen: nothing else, because this doesn't look like an app directory\. To add Honeybadger to an app, the user can run the wizard in that app's directory\.\n/);
});

test("a script's plan says the approved command starts an agent in a terminal", { skip: process.platform === "win32" }, () => {
  const bin = tmp();
  writeFileSync(join(bin, "opencode"), "#!/bin/sh\nexit 0\n");
  chmodSync(join(bin, "opencode"), 0o755);
  const args = ["--agent", "opencode", "--region", "us", "--scope", "global"];
  const result = run(args, { path: bin });
  assert.equal(result.status, 0, result.out);
  assert.match(result.stdout, /\nThen, to add Honeybadger to this app: when the command below runs in a terminal, it starts OpenCode to do it\. Otherwise, the user starts a new OpenCode session here and uses the honeybadger-get-started skill\. The first time that session uses the Honeybadger MCP server, it asks the user to log in to Honeybadger in their browser\.\n/);
  // Not when an agent runs it, which never starts another, with --tools-only, or with --no-input, which the command keeps
  for (const [extra, env] of [[[], { OPENCODE: "1" }], [["--tools-only"], {}], [["--no-input"], {}]]) {
    const other = run([...args, ...extra], { path: bin, env });
    assert.doesNotMatch(other.stdout, /Run in a terminal/);
  }
});

test("the plan names each MCP config file, and says when it replaces an entry", () => {
  const home = tmp();
  mkdirSync(join(home, ".cursor"));
  writeFileSync(join(home, ".cursor", "mcp.json"), JSON.stringify({ mcpServers: { honeybadger: { url: "https://old" } } }));
  const result = run(["--agent", "cursor", "--agent", "gemini", "--region", "eu", "--scope", "global"], { home });
  assert.equal(result.status, 0, result.out);
  assert.ok(result.stdout.includes([
    "  Adding the EU MCP server to Cursor and Gemini CLI",
    "    add-mcp: honeybadger = https://eu-mcp.honeybadger.io/mcp",
    `      ${join("~", ".cursor", "mcp.json")} (replaces its honeybadger entry)`,
    `      ${join("~", ".gemini", "settings.json")}`,
  ].join("\n")), result.stdout);
  // In a project, paths are relative to the root
  const project = run(["--agent", "cursor", "--region", "us", "--scope", "project"]);
  assert.match(project.stdout, /add-mcp: honeybadger = https:\/\/mcp\.honeybadger\.io\/mcp\n {6}\.cursor\/mcp\.json\n/);
});

test("a project plan shows its root and notes uncommitted changes", () => {
  const result = run(["--agent", "other", "--region", "us", "--scope", "project"]);
  assert.equal(result.status, 0, result.out);
  assert.match(result.stdout, /Scope: this project only \(.*app\)/);
  // The user acts on it before approving, so it comes before what the wizard would run
  assert.match(result.stdout, /\nBefore installing:\n  This repository has uncommitted changes\. The wizard would write files in it, and adding Honeybadger to this app would edit more\. The user may want to commit or stash their changes first\.\n\nThe wizard would run:/);
  // --tools-only writes the same files
  const tools = run(["--agent", "other", "--region", "us", "--scope", "project", "--tools-only"]);
  assert.match(tools.stdout, /Before installing:\n  This repository has uncommitted changes, and the wizard would write files in it\. The user may want to commit or stash their changes first\./);
});

test("--tools-only outside an app has no Then: line", () => {
  const result = run(["--agent", "other", "--region", "us", "--scope", "global", "--tools-only"], { app: false });
  assert.equal(result.status, 0, result.out);
  assert.doesNotMatch(result.stdout, /Then:|To add Honeybadger|doesn't look like an app/);
});

test("an agent run installs, never starts an agent, and ends with the next steps", { skip: process.platform === "win32" }, () => {
  // Stand-ins: npx for the skills CLI, and an OpenCode that records being started.
  const bin = tmp();
  const started = join(bin, "started");
  writeFileSync(join(bin, "npx"), "#!/bin/sh\nexit 0\n");
  writeFileSync(join(bin, "opencode"), `#!/bin/sh\n: > ${JSON.stringify(started)}\nexit 0\n`);
  for (const name of ["npx", "opencode"]) chmodSync(join(bin, name), 0o755);
  const result = run(["--agent", "opencode", "--region", "eu", "--scope", "global", "--yes"],
    { env: { OPENCODE: "1" }, path: bin });
  assert.equal(result.status, 0, result.out);
  assert.ok(!existsSync(started), "started OpenCode");
  assert.match(result.out, /Honeybadger's skills and MCP server are installed for OpenCode, for all projects, in the EU region\./);
  assert.ok(result.out.includes(prompt("eu")));
  assert.doesNotMatch(result.out, /in this directory and ask|Starting OpenCode/);
});

test("an agent run that sets up Antigravity CLI doesn't start it, and says how to log in there", { skip: process.platform === "win32" }, () => {
  const bin = tmp();
  const started = join(bin, "started");
  writeFileSync(join(bin, "npx"), "#!/bin/sh\nexit 0\n");
  writeFileSync(join(bin, "agy"), `#!/bin/sh\n: > ${JSON.stringify(started)}\nexit 0\n`);
  for (const name of ["npx", "agy"]) chmodSync(join(bin, name), 0o755);
  const result = run(["--agent", "antigravity", "--region", "us", "--scope", "global", "--yes"],
    { env: { CLAUDECODE: "1" }, path: bin });
  assert.equal(result.status, 0, result.out);
  assert.ok(!existsSync(started), "started Antigravity CLI");
  assert.match(result.out, /installed for Antigravity CLI, for all projects, in the US region\./);
  assert.ok(result.out.includes("- Tell the user how to log in to Honeybadger in Antigravity CLI: type /mcp, select honeybadger and choose Authenticate."), result.out);
  assert.doesNotMatch(result.out, /Start Antigravity CLI in this directory and ask/);
});

test("an agent run that leaves the install to the user doesn't say it's installed", { skip: process.platform === "win32" }, () => {
  // Claude Code isn't on the test PATH, so the wizard can only print its commands
  const result = run(["--agent", "claude", "--region", "eu", "--scope", "global", "--yes"], { env: { CLAUDECODE: "1" } });
  assert.equal(result.status, 0, result.out);
  assert.match(result.out, /claude plugin install/);
  assert.match(result.out, /Honeybadger isn't set up for Claude Code yet \(all projects, EU region\)\. The wizard couldn't run the commands above\./);
  assert.doesNotMatch(result.out, /are installed/);
});

test("--yes without a terminal or an agent installs, and never starts an agent", { skip: process.platform === "win32" }, () => {
  const bin = tmp();
  const started = join(bin, "started");
  writeFileSync(join(bin, "npx"), "#!/bin/sh\nexit 0\n");
  writeFileSync(join(bin, "opencode"), `#!/bin/sh\n: > ${JSON.stringify(started)}\nexit 0\n`);
  for (const name of ["npx", "opencode"]) chmodSync(join(bin, name), 0o755);
  const result = run(["--agent", "opencode", "--region", "us", "--scope", "global", "--yes"], { path: bin });
  assert.equal(result.status, 0, result.out);
  assert.ok(!existsSync(started), "started OpenCode");
  assert.match(result.out, /Installing the Honeybadger skills for OpenCode/);
  assert.doesNotMatch(result.out, /Nothing was installed/);
});

test("an agent's run outside an app says how to add Honeybadger to an app later; a --tools-only run doesn't", { skip: process.platform === "win32" }, () => {
  const bin = tmp();
  writeFileSync(join(bin, "npx"), "#!/bin/sh\nexit 0\n");
  chmodSync(join(bin, "npx"), 0o755);
  const args = ["--agent", "opencode", "--region", "us", "--yes"];
  const away = run([...args, "--scope", "global"], { env: { OPENCODE: "1" }, path: bin, app: false });
  assert.equal(away.status, 0, away.out);
  assert.match(away.out, /- To add Honeybadger to an app later, the user can start a new session in that app's directory and use the honeybadger-get-started skill\./);
  assert.doesNotMatch(away.out, /this app now|app-setup\.md/);
  const project = run([...args, "--scope", "project"], { env: { OPENCODE: "1" }, path: bin, app: false });
  assert.match(project.out, /\n- To add Honeybadger to an app, the user can run the wizard in that app's directory\.\n/);
  // A real run's summary has no Then: line: the next steps say what comes next
  assert.doesNotMatch(project.out, /Then/);
  const tools = run([...args, "--scope", "global", "--tools-only"], { env: { OPENCODE: "1" }, path: bin });
  assert.equal(tools.status, 0, tools.out);
  assert.match(tools.out, /- Tell the user that Honeybadger's skills and MCP server are installed, and that they load in a new OpenCode session, not this one\./);
  assert.doesNotMatch(tools.out, /Then|To add Honeybadger/);
});

test("the user's steps show notes, the restart, and each agent's login, to either reader", () => {
  const noted = { title: "Add the MCP server to Claude Code", snippet: "{}", note: "Move the servers first, then add this one:" };
  const pi = { title: "Log in to Honeybadger in Pi", manual: [["pi", "mcp", "login", "honeybadger"]], loginFor: "pi" };
  const [claude, agy, piAgent] = ["claude", "antigravity", "pi"].map((id) => AGENTS.find((agent) => agent.id === id));
  const restart = "Start a new agent session to load the skills and MCP server.";
  const theirs = userSteps([noted, pi], [claude, agy, piAgent], { detail: true, restart });
  assert.deepEqual(theirs, [
    "  - Add the MCP server to Claude Code. Move the servers first, then add this one:\n      {}",
    `  - ${restart}`,
    // Logins are grouped, so it's clear which applies to which agent
    "  - Log in to Honeybadger in each agent:",
    "      - Pi: run `pi mcp login honeybadger`.",
    "      - Antigravity CLI: type /mcp, select honeybadger and choose Authenticate.",
    "      - Claude Code: log in from their browser when it first uses the MCP server.",
  ]);
  // A person's summary keeps the note, and leaves the commands for after installing
  const yours = userSteps([noted, pi], [claude, piAgent], { you: true });
  assert.deepEqual(yours.slice(1), [
    "  - Log in to Honeybadger in each agent:",
    "      - Pi: run a command, shown after installing.",
    "      - Claude Code: log in from your browser when it first uses the MCP server.",
  ]);
  // Every agent uses the browser login: one line
  assert.deepEqual(userSteps([], [claude], { you: true }),
    ["  - Log in to Honeybadger in your browser when your agent first uses the MCP server."]);
  assert.deepEqual(userSteps([], [claude]),
    ["  - Log in to Honeybadger in their browser when their agent first uses the MCP server."]);
  // More than three agents that use the browser login
  const four = ["claude", "codex", "cursor", "gemini", "antigravity"].map((id) => AGENTS.find((agent) => agent.id === id));
  assert.equal(userSteps([], four, { you: true }).at(-1),
    "      - Your other agents: log in from your browser when they first use the MCP server.");
  // With the unlisted other agent in the run too, "Your other agents" would read as that one
  const other = AGENTS.find((agent) => agent.id === "other");
  assert.equal(userSteps([], [...four, other], { you: true }).at(-1),
    "      - The rest: log in from your browser when they first use the MCP server.");
  // The summary has the user's steps even when the wizard runs nothing itself
  assert.match(summaryExtras({ manual: [pi], agents: [piAgent], then: "Then: nothing else." }),
    /^After installing, you need to:\n  - Log in to Honeybadger in Pi: run a command, shown after installing\.\n\nThen: nothing else\.$/);
  const plan = planText({ version: "1.0.0", agents: [AGENTS[0]], scope: "global", region: "us", steps: [noted], then: "Then: x", restart, cwd: "/a" });
  assert.ok(plan.includes(theirs[0]));
  assert.ok(plan.includes(`  - ${restart}`));
});

test("the plan's install command keeps --no-input, so the approved run can't start an agent", () => {
  const result = run(["--agent", "cursor", "--region", "us", "--scope", "global", "--no-input"]);
  assert.equal(result.status, 0, result.out);
  assert.match(result.stdout, /--agent cursor --region us --scope global --no-input --yes\n/);
});

test("the stand-in agents leave their marker with the tests' PATH, which has no touch", { skip: process.platform === "win32" }, () => {
  const bin = tmp();
  const started = join(bin, "started");
  writeFileSync(join(bin, "opencode"), `#!/bin/sh\n: > ${JSON.stringify(started)}\nexit 0\n`);
  chmodSync(join(bin, "opencode"), 0o755);
  const result = spawnSync(join(bin, "opencode"), [], { env: { PATH: toolsPath() } });
  assert.equal(result.status, 0, String(result.stderr));
  assert.ok(existsSync(started));
});

test("a global plan in an app notes uncommitted changes, except with --tools-only", () => {
  // run() leaves package.json uncommitted
  const result = run(["--agent", "other", "--region", "us", "--scope", "global"]);
  assert.equal(result.status, 0, result.out);
  assert.match(result.stdout, /\nBefore installing:\n  This repository has uncommitted changes, and adding Honeybadger to this app would edit files in it\. The user may want to commit or stash their changes first\.\n/);
  assert.doesNotMatch(result.stdout, /the wizard would write files/);
  const tools = run(["--agent", "other", "--region", "us", "--scope", "global", "--tools-only"]);
  assert.doesNotMatch(tools.stdout, /uncommitted/);
});

test("in CI, the plan's install command has --no-input", () => {
  const result = run(["--agent", "cursor", "--region", "us", "--scope", "global"], { env: { CI: "true" } });
  assert.equal(result.status, 0, result.out);
  assert.match(result.stdout, /--agent cursor --region us --scope global --no-input --yes\n/);
});

test("every agent's plan says to start a new session to load the skills and MCP server", { skip: process.platform === "win32" }, () => {
  const bin = tmp();
  writeFileSync(join(bin, "claude"), "#!/bin/sh\necho '[]'\n");
  chmodSync(join(bin, "claude"), 0o755);
  // With --tools-only nothing comes next, so the plan says to start a new session
  const result = run(["--region", "us", "--scope", "global", "--tools-only"], { env: { CLAUDECODE: "1" }, path: bin });
  assert.equal(result.status, 0, result.out);
  assert.match(result.stdout, /\n  - Start a new Claude Code session to load the skills and MCP server\.\n/);
  for (const [env, name] of [[{ CODEX_THREAD_ID: "x" }, "Codex"], [{ ANTIGRAVITY_AGENT: "1" }, "Antigravity CLI"]]) {
    const other = run(["--region", "us", "--scope", "project", "--tools-only"], { env, path: bin });
    assert.match(other.stdout, new RegExp(`\\n  - Start a new ${name} session to load the skills and MCP server\\.\\n`));
  }
  const several = run(["--agent", "claude", "--agent", "codex", "--region", "us", "--scope", "global", "--tools-only"], { path: bin });
  assert.match(several.stdout, /\n  - Start a new Claude Code or Codex session to load the skills and MCP server\.\n/);
  assert.doesNotMatch(several.stdout, /restart it/);
  // Adding Honeybadger to this app next starts a new Claude Code session, so there's no separate line for it
  const app = run(["--region", "us", "--scope", "global"], { env: { CLAUDECODE: "1" }, path: bin });
  assert.match(app.stdout, /\nThen, to add Honeybadger to this app, the user starts a new Claude Code session in \S*app and enters: "Use the honeybadger-get-started skill/);
  assert.doesNotMatch(app.stdout, /to load the skills and MCP server/);
  // The browser login happens in that session, so it's in the Then line, not the list
  assert.match(app.stdout, /\." The first time that session uses the Honeybadger MCP server, it asks the user to log in to Honeybadger in their browser\.\n/);
  assert.doesNotMatch(app.stdout, /After installing/);
});

test("a config file that agents share is listed once, and says if any of them replaces an entry", () => {
  const step = { title: "Adding the MCP server to Claude Code, GitHub Copilot CLI and Cursor", mcp: ["claude-code", "github-copilot-cli", "cursor"],
    name: "honeybadger", url: "https://mcp.honeybadger.io/mcp" };
  const files = { "claude-code": { path: ".mcp.json", servers: [] }, "github-copilot-cli": { path: ".mcp.json", servers: ["honeybadger"] },
    cursor: { path: ".cursor/mcp.json", servers: [] } };
  assert.equal(describe(step, files), [
    "  add-mcp: honeybadger = https://mcp.honeybadger.io/mcp",
    "    .mcp.json (replaces its honeybadger entry)",
    "    .cursor/mcp.json",
  ].join("\n"));
});

test("an agent's install run is worded for an agent", { skip: process.platform === "win32" }, () => {
  const bin = tmp();
  writeFileSync(join(bin, "npx"), "#!/bin/sh\nexit 0\n");
  chmodSync(join(bin, "npx"), 0o755);
  const result = run(["--region", "us", "--scope", "project", "--yes"], { env: { OPENCODE: "1" }, path: bin });
  assert.equal(result.status, 0, result.out);
  assert.match(result.out, /Checking the agents/);
  assert.match(result.out.replace(/ *│\n│ +/g, " "), /The user can commit these files to share this setup with their team\. Don't commit them unless the user asks\./);
  assert.doesNotMatch(result.out, /Checking your agents|if you want to share this setup with your team/);
});

test("an Amp project run names Amp's own file without telling anyone to ignore it", { skip: process.platform === "win32" }, () => {
  const bin = tmp();
  writeFileSync(join(bin, "npx"), "#!/bin/sh\nexit 0\n");
  writeFileSync(join(bin, "amp"), '#!/bin/sh\n/bin/mkdir -p .amp && : > .amp/settings.json && : > .amp/settings.json.amp-write-meta\nexit 0\n');
  for (const name of ["npx", "amp"]) chmodSync(join(bin, name), 0o755);
  const result = run(["--agent", "amp", "--region", "us", "--scope", "project", "--yes"], { path: bin });
  assert.equal(result.status, 0, result.out);
  const path = join(".amp", "settings.json.amp-write-meta");
  assert.ok(result.out.includes(`Amp also wrote ${path}, where it records when it last changed its settings. You don't need to commit it.`), result.out);
  assert.doesNotMatch(result.out, /machine only|\.gitignore/);
});

test("a person and a --tools-only run get no Then: line when nothing follows the install; an agent outside an app does", () => {
  assert.equal(thenLine("tools", { you: true }), undefined);
  assert.equal(thenLine("noApp", { you: true }), undefined);
  assert.equal(thenLine("tools"), undefined);
  assert.equal(thenLine("noApp"), "Then: nothing else, because this doesn't look like an app directory. To add Honeybadger to an app later, " +
    "the user can start a new session in that app's directory and use the honeybadger-get-started skill.");
  // A project install covers only this directory, which isn't an app
  assert.equal(thenLine("noApp", { later: { project: true } }),
    "Then: nothing else, because this doesn't look like an app directory. To add Honeybadger to an app, the user can run the wizard in that app's directory.");
  assert.match(summaryExtras({ manual: [], agents: [], then: undefined }), /first uses the MCP server\.$/);
  const plan = planText({ version: "1.0.0", agents: [AGENTS[0]], scope: "global", region: "us", steps: [], then: undefined, cwd: "/a", you: true });
  assert.doesNotMatch(plan, /Then:|undefined|\n\n\n/);
});

test("Antigravity CLI's MCP step lists its file like the add-mcp steps", () => {
  const step = { title: "Adding the MCP server to Antigravity CLI", mcp: ["antigravity"], name: "honeybadger", url: "https://mcp.honeybadger.io/mcp" };
  assert.equal(describe(step), "  honeybadger = https://mcp.honeybadger.io/mcp\n    ~/.gemini/config/mcp_config.json");
  assert.equal(describe({ ...step, local: true }, { antigravity: { path: ".agents/mcp_config.json", servers: ["honeybadger"] } }),
    "  honeybadger = https://mcp.honeybadger.io/mcp\n    .agents/mcp_config.json (replaces its honeybadger entry)");
});
