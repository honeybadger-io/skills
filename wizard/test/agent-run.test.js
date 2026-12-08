import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { AGENTS, prompt } from "../src/agents.js";
import { describe, planText, summaryExtras, userSteps } from "../src/report.js";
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
  assert.match(message, /^Codex started the wizard, so it can't ask questions\. Ask the user, then run it again with these flags:/);
  assert.match(message, /--region <us\|eu> .*Don't guess: EU accounts need eu\./);
  assert.match(message, /--scope <global\|project>/);
  assert.doesNotMatch(message, /--agent <id>|--yes|found signs/);
  assert.match(message, /\nThe wizard then prints a plan and installs nothing\.\n/);
  assert.match(message, /For example: npx -y @honeybadger-io\/wizard@latest --region <us\|eu> --scope <global\|project>$/);

  const one = missingFlagsMessage(["scope"], { agent: { id: "codex", ids: ["codex"] }, ids, names });
  assert.match(one, /run it again with this flag:/);

  const unknown = missingFlagsMessage(["agent"], { agent: { id: undefined, ids: [] }, ids, names });
  // The agent knows its own ID, so it isn't told to ask the user
  assert.match(unknown, /^The wizard can't tell which agent is running it\. Run it again with --agent set to your ID\.\n/);
  assert.doesNotMatch(unknown, /Ask the user/);
  assert.match(unknown, new RegExp(`The agent to set up\\. Repeat it to set up more than one: ${ids.join(", ")}\\.`));
  assert.match(unknown, /--agent <id> --region <us\|eu> --scope <global\|project>$/);
  assert.doesNotMatch(unknown, /found signs/);

  const two = missingFlagsMessage(["agent"], { agent: { id: undefined, ids: ["claude", "codex"] }, ids, names });
  assert.equal(two.split("\n")[0], "The wizard found signs of both Claude Code and Codex.");
  assert.match(two.split("\n")[1], /^The wizard can't tell which agent is running it\./);

  // With --region or --scope missing too, it asks the user for those only
  const mixed = missingFlagsMessage(["agent", "region"], { agent: { id: undefined, ids: [] }, given: { scope: "global" }, ids, names });
  assert.equal(mixed.split("\n")[0], "The wizard can't tell which agent is running it, and it can't ask questions. " +
    "Ask the user for --region, then run it again with these flags, with --agent set to your ID:");
  // An unknown agent that gave --agent is asked about the rest as before
  const named = missingFlagsMessage(["region"], { agent: { id: undefined, ids: [] }, given: { agents: ["codex"], scope: "global" }, ids, names });
  assert.match(named, /^A coding agent started the wizard, so it can't ask questions\. Ask the user, then run it again with this flag:/);

  // The example keeps the values already given
  const given = missingFlagsMessage(["region", "scope"], { agent: { id: undefined, ids: [] }, given: { agents: ["gemini", "codex"] }, ids, names });
  assert.match(given, /For example: npx -y @honeybadger-io\/wizard@latest --agent gemini --agent codex --region <us\|eu> --scope <global\|project>$/);
  const region = missingFlagsMessage(["scope"], { agent: { id: "claude", ids: ["claude"] }, given: { region: "eu" }, ids, names });
  assert.match(region, /For example: npx -y @honeybadger-io\/wizard@latest --region eu --scope <global\|project>$/);

  // With --yes there's no plan, and the example keeps --yes
  const approved = missingFlagsMessage(["region"], { agent: { id: "claude", ids: ["claude"] }, yes: true, ids, names });
  assert.doesNotMatch(approved, /prints a plan/);
  assert.match(approved, /--scope <global\|project> --yes$/);

  const script = missingFlagsMessage(["agent", "region", "scope"], { ids, names });
  assert.match(script, /^There's no terminal, so the wizard can't ask questions\. Run it again with these flags:/);
  assert.match(script, /The wizard then prints a plan and installs nothing\. To install without a plan, as in CI, add --yes\./);
  assert.match(script, /For example: npx -y @honeybadger-io\/wizard@latest --agent <id> --region <us\|eu> --scope <global\|project>$/);

  const noInput = missingFlagsMessage(["agent"], { noInput: true, given: { region: "eu", scope: "global" }, ids, names });
  assert.match(noInput, /^With --no-input the wizard doesn't ask questions\. Run it again with this flag:\n  --agent <id> /);
  assert.match(noInput, /The wizard then prints a plan and installs nothing\. To install without a plan, add --yes\./);
  assert.match(noInput, /For example: npx -y @honeybadger-io\/wizard@latest --agent <id> --region eu --scope global --no-input$/);
  const ci = missingFlagsMessage(["agent", "region", "scope"], { ci: true, ids, names });
  assert.match(ci, /^In CI the wizard doesn't ask questions\. Run it again with these flags:/);
  assert.match(ci, /--scope <global\|project>$/);

  const person = missingFlagsMessage(["region", "scope"], { tty: true, yes: true, ids, names });
  assert.match(person, /^With --yes the wizard doesn't ask questions, so it needs these flags:/);
  assert.match(person, /For example: npx -y @honeybadger-io\/wizard@latest --region <us\|eu> --scope <global\|project> --yes$/);
});

test("nextSteps tells the agent what was installed and what to do next", () => {
  const text = nextSteps({ agents: "Claude Code", project: false, region: "eu", pending: false, prompt: prompt("eu") });
  assert.equal(text.split("\n")[0], "Honeybadger's skills and MCP server are installed for Claude Code, for all projects, in the EU region.");
  assert.match(text, /usually load only in a new session, so assume this session doesn't have them\./);
  assert.ok(text.includes("- To add Honeybadger to this app now, follow https://docs.honeybadger.io/agent-setup.md."));
  assert.ok(text.includes(`start a new session in this directory and enter: "${prompt("eu")}"`));
  assert.doesNotMatch(text, /Antigravity/);
  assert.doesNotMatch(text, /isn't finished|Show those steps|once the steps above are done/);
  assert.match(text, /- Or ask the user to start a new session in this directory/);

  const project = nextSteps({ agents: "Codex and Pi", project: true, region: "us", dir: "~/app", pending: true, prompt: prompt("us") });
  // Steps left for the user: the setup isn't called installed
  assert.equal(project.split("\n")[0],
    "Honeybadger's setup for Codex and Pi, for this project, in the US region isn't finished: the wizard didn't do the steps printed above.");
  assert.equal(project.split("\n")[3],
    "- Show those steps to the user. Run one yourself only if it needs no login or other input from the user.");
  assert.doesNotMatch(project, /are installed/);
  assert.match(project, /- Or, once the steps above are done, ask the user to start a new session in ~\/app and enter/);

  // Nothing to add Honeybadger to next: one line for later instead
  const tools = nextSteps({ agents: "Codex", project: false, region: "us", pending: false, prompt: prompt("us"), addToApp: false });
  assert.ok(tools.includes("- To add Honeybadger to an app later, follow https://docs.honeybadger.io/agent-setup.md in that app's directory."));
  assert.doesNotMatch(tools, /this app now|start a new session/);
});

test("an agent missing flags gets them listed and exit 2, before anything runs", () => {
  const result = run([], { env: { CLAUDECODE: "1" } });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /^Claude Code started the wizard/);
  for (const flag of ["--region <us|eu>", "--scope <global|project>"]) assert.ok(result.stderr.includes(flag), flag);
  assert.doesNotMatch(result.stderr, /--agent <id>  /);
  assert.doesNotMatch(result.stdout, /Honeybadger setup/);
});

test("the agent setup guide's wizard command prints a plan and installs nothing", () => {
  // These flags mirror step 7 of https://docs.honeybadger.io/agent-setup.md (source: honeybadger-io/docs,
  // src/data/agent-setup.md), which runs: npx -y @honeybadger-io/wizard@latest <these flags>
  const result = run(["--no-input", "--dry-run", "--tools-only", "--region", "us", "--scope", "global"], { env: { CLAUDECODE: "1" } });
  assert.equal(result.status, 0, result.out);
  assert.match(result.stdout, /^Honeybadger wizard \S+: what this run would do\n/);
  assert.match(result.stdout, /Agents: Claude Code, which is running the wizard\./);
  assert.match(result.stdout, /\nThen: nothing else\./);
  assert.match(result.stdout, /Nothing was installed\.\n$/);
  assert.ok(!existsSync(join(result.home, ".claude")), "changed Claude Code's config");
  assert.ok(!existsSync(join(result.home, ".agents")), "installed the skills");
});

test("an agent with a terminal, like Codex, can't be asked either", () => {
  // stdin isn't a terminal in tests, but Codex's sign counts either way: see detectAgent's tests
  const result = run(["--region", "us"], { env: { CODEX_THREAD_ID: "x" } });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /^Codex started the wizard/);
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
  assert.match(result.stdout, /\nThen: add Honeybadger to this app\. After installing, follow https:\/\/docs\.honeybadger\.io\/agent-setup\.md\.\n/);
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
  assert.match(result.stdout, /\nThen: nothing else\. To add Honeybadger to an app later, follow/);
});

test("a detected agent is the default --agent, and the plan says so", () => {
  const result = run(["--region", "us", "--scope", "global", "--dry-run", "--yes"], { env: { OPENCODE: "1" } });
  assert.equal(result.status, 0, result.out);
  assert.match(result.stdout, /\nAgents: OpenCode, which is running the wizard\.\n/);
  assert.match(result.stdout, /--agent opencode --region us --scope global --yes\n/);
  // --dry-run wins over --yes
  assert.match(result.stdout, /Nothing was installed\.\n$/);
  assert.ok(!existsSync(join(result.home, ".agents")), "installed the skills");
});

test("a plan the wizard can't install itself shows the steps and no command", () => {
  // Claude Code isn't on the test PATH
  const result = run(["--region", "us", "--scope", "global"], { env: { CLAUDECODE: "1" } });
  assert.equal(result.status, 0, result.out);
  assert.match(result.stdout, /\nTo install, the user needs to:\n  - Install the Honeybadger plugin in Claude Code by running:\n {6}claude plugin marketplace add/);
  assert.doesNotMatch(result.stdout, /The wizard would run:|After installing, the user|npx -y @honeybadger-io/);
  assert.match(result.stdout, /\nThe wizard can't install anything for Claude Code itself\. Show the user these steps\. Run one yourself only if they approve and it needs no login\.\n\nNothing was installed\.\n$/);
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
  assert.match(result.stdout, /Then: nothing else, because this doesn't look like an app directory\./);
});

test("a script's plan says the approved command starts an agent in a terminal", { skip: process.platform === "win32" }, () => {
  const bin = tmp();
  writeFileSync(join(bin, "opencode"), "#!/bin/sh\nexit 0\n");
  chmodSync(join(bin, "opencode"), 0o755);
  const args = ["--agent", "opencode", "--region", "us", "--scope", "global"];
  const result = run(args, { path: bin });
  assert.equal(result.status, 0, result.out);
  assert.match(result.stdout, /\nThen: add Honeybadger to this app\. Run in a terminal, the command below starts OpenCode to do it\. Otherwise, follow https:\/\/docs\.honeybadger\.io\/agent-setup\.md\.\n/);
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
  assert.match(result.stdout, /Notes:\n  This repository has uncommitted changes\. The wizard will write files in it, and adding Honeybadger to this app will edit more\./);
  // --tools-only writes the same files
  const tools = run(["--agent", "other", "--region", "us", "--scope", "project", "--tools-only"]);
  assert.match(tools.stdout, /Notes:\n  This repository has uncommitted changes, and the wizard will write files in it\. The user may want to commit or stash them first\./);
});

test("--tools-only outside an app gives --tools-only as the reason", () => {
  const result = run(["--agent", "other", "--region", "us", "--scope", "global", "--tools-only"], { app: false });
  assert.equal(result.status, 0, result.out);
  assert.match(result.stdout, /\nThen: nothing else\. To add Honeybadger to an app later/);
  assert.doesNotMatch(result.stdout, /doesn't look like an app/);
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
  assert.doesNotMatch(result.out, /Start your agent with|Starting OpenCode/);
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
  assert.ok(result.out.includes("- In Antigravity CLI, type /mcp, select honeybadger and choose Authenticate to log in to Honeybadger."));
  assert.doesNotMatch(result.out, /Start your agent with/);
});

test("an agent run that leaves the install to the user doesn't say it's installed", { skip: process.platform === "win32" }, () => {
  // Claude Code isn't on the test PATH, so the wizard can only print its commands
  const result = run(["--agent", "claude", "--region", "eu", "--scope", "global", "--yes"], { env: { CLAUDECODE: "1" } });
  assert.equal(result.status, 0, result.out);
  assert.match(result.out, /claude plugin install/);
  assert.match(result.out, /Honeybadger's setup for Claude Code, for all projects, in the EU region isn't finished: the wizard didn't do the steps printed above\./);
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

test("an agent's --tools-only run, or one outside an app, says how to add Honeybadger to an app later", { skip: process.platform === "win32" }, () => {
  const bin = tmp();
  writeFileSync(join(bin, "npx"), "#!/bin/sh\nexit 0\n");
  chmodSync(join(bin, "npx"), 0o755);
  for (const [args, app] of [[["--tools-only"], true], [[], false]]) {
    const result = run(["--agent", "opencode", "--region", "us", "--scope", "global", "--yes", ...args], { env: { OPENCODE: "1" }, path: bin, app });
    assert.equal(result.status, 0, result.out);
    assert.match(result.out, /- To add Honeybadger to an app later, follow https:\/\/docs\.honeybadger\.io\/agent-setup\.md in that app's directory\./);
    assert.doesNotMatch(result.out, /this app now|start a new session/);
  }
});

test("the user's steps show notes, the Claude Code restart, and logins, to either reader", () => {
  const noted = { title: "Add the MCP server to Claude Code", snippet: "{}", note: "Move the servers first, then add this one:" };
  const pi = { title: "Log in to Honeybadger in Pi", manual: [["pi", "mcp", "login", "honeybadger"]] };
  const agy = AGENTS.find((agent) => agent.id === "antigravity");
  const restart = "If Claude Code is already open, restart it to load the plugin's MCP server.";
  const theirs = userSteps([noted, pi], [agy], { detail: true, restart });
  assert.deepEqual(theirs, [
    "  - Add the MCP server to Claude Code. Move the servers first, then add this one:\n      {}",
    "  - Log in to Honeybadger in Pi by running:\n      pi mcp login honeybadger",
    `  - ${restart}`,
    "  - Log in to Honeybadger in their browser the first time a session uses the MCP server.",
    "  - In Antigravity CLI, type /mcp, select honeybadger and choose Authenticate.",
  ]);
  // A person's summary keeps the note, and leaves the rest for after installing
  const yours = userSteps([noted, pi], [], { you: true, restart });
  assert.equal(yours[0], theirs[0]);
  assert.equal(yours[1], "  - Log in to Honeybadger in Pi. The command is shown after installing.");
  assert.equal(yours[3], "  - Log in to Honeybadger in your browser the first time a session uses the MCP server.");
  // The summary has the user's steps even when the wizard runs nothing itself
  assert.match(summaryExtras({ manual: [pi], agents: [], then: "Then: nothing else." }),
    /^After installing, you need to:\n  - Log in to Honeybadger in Pi\. .*\n.*\n\nThen: nothing else\.$/);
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
  assert.match(result.stdout, /\n  This repository has uncommitted changes, and adding Honeybadger to this app will edit files in it\. The user may want to commit or stash them first\.\n/);
  assert.doesNotMatch(result.stdout, /the wizard will write files/);
  const tools = run(["--agent", "other", "--region", "us", "--scope", "global", "--tools-only"]);
  assert.doesNotMatch(tools.stdout, /uncommitted/);
});

test("in CI, the plan's install command has --no-input", () => {
  const result = run(["--agent", "cursor", "--region", "us", "--scope", "global"], { env: { CI: "true" } });
  assert.equal(result.status, 0, result.out);
  assert.match(result.stdout, /--agent cursor --region us --scope global --no-input --yes\n/);
});

test("Claude Code running the wizard is told to start a new session; for another agent the restart line stays", { skip: process.platform === "win32" }, () => {
  const bin = tmp();
  writeFileSync(join(bin, "claude"), "#!/bin/sh\necho '[]'\n");
  chmodSync(join(bin, "claude"), 0o755);
  const result = run(["--region", "us", "--scope", "global"], { env: { CLAUDECODE: "1" }, path: bin });
  assert.equal(result.status, 0, result.out);
  assert.match(result.stdout, /\n  - Start a new Claude Code session to load the plugin's MCP server\.\n/);
  const other = run(["--agent", "claude", "--region", "us", "--scope", "global"], { env: { OPENCODE: "1" }, path: bin });
  assert.match(other.stdout, /\n  - If Claude Code is already open, restart it to load the plugin's MCP server\.\n/);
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
  assert.match(result.out, /Commit these files to share this setup with the user's team\./);
  assert.doesNotMatch(result.out, /Checking your agents|if you want to share this setup with your team/);
});

test("Antigravity CLI's MCP step lists its file like the add-mcp steps", () => {
  const step = { title: "Adding the MCP server to Antigravity CLI", mcp: ["antigravity"], name: "honeybadger", url: "https://mcp.honeybadger.io/mcp" };
  assert.equal(describe(step), "  honeybadger = https://mcp.honeybadger.io/mcp\n    ~/.gemini/config/mcp_config.json");
  assert.equal(describe({ ...step, local: true }, { antigravity: { path: ".agents/mcp_config.json", servers: ["honeybadger"] } }),
    "  honeybadger = https://mcp.honeybadger.io/mcp\n    .agents/mcp_config.json (replaces its honeybadger entry)");
});
