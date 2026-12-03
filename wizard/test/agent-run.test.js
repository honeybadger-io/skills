import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { AGENTS, prompt } from "../src/agents.js";
import { AGENT_SIGNS, detectAgent, missingFlags, missingFlagsMessage, nextSteps } from "../src/agent-run.js";

const tmp = () => mkdtempSync(join(tmpdir(), "hb-wizard-"));
const wizard = fileURLToPath(new URL("../bin/wizard.js", import.meta.url));
const ids = AGENTS.map((agent) => agent.id);
const names = Object.fromEntries(AGENTS.map((agent) => [agent.id, agent.name]));

// Tests may run inside an agent, so the wizard runs without its variables.
const clean = (env = process.env) => Object.fromEntries(Object.entries(env).filter(([key]) => !AGENT_SIGNS.includes(key)));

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
function run(args, { env = {}, path } = {}) {
  const home = tmp();
  const cwd = join(home, "app");
  mkdirSync(cwd);
  spawnSync("git", ["init", "-q"], { cwd });
  writeFileSync(join(cwd, "package.json"), "{}");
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
  ];
  for (const [env, id] of cases) assert.deepEqual(detectAgent(env, false), { id }, JSON.stringify(env));
  // AGENT_SIGNS, which tests clear, covers every variable
  for (const [env] of cases) for (const key of Object.keys(env)) assert.ok(AGENT_SIGNS.includes(key), key);
  assert.deepEqual(detectAgent({ AI_AGENT: "someagent" }, false), { id: undefined });
  assert.equal(detectAgent({}, false), undefined);
  assert.equal(detectAgent({ AGENT: "1", CODEX_CI: "0", GEMINI_CLI: "", PI_CODING_AGENT: "1" }, false), undefined);
});

test("detectAgent counts CLAUDECODE and AI_AGENT only without a terminal, and the others with one too", () => {
  // IDE extensions set CLAUDECODE in terminals where a person types
  assert.equal(detectAgent({ CLAUDECODE: "1" }, true), undefined);
  assert.equal(detectAgent({ AI_AGENT: "claude-code_2-1-332_agent" }, true), undefined);
  assert.deepEqual(detectAgent({ CLAUDECODE: "1", CLAUDE_CODE_CHILD_SESSION: "1" }, true), { id: "claude" });
  // Codex runs commands in a terminal
  assert.deepEqual(detectAgent({ CODEX_CI: "1", CODEX_THREAD_ID: "x" }, true), { id: "codex" });
  assert.deepEqual(detectAgent({ GEMINI_CLI: "1" }, true), { id: "gemini" });
});

test("missingFlags: an agent needs all four flags, a dry run no --yes", () => {
  const agent = { id: "claude" };
  assert.deepEqual(missingFlags({}, { agent, tty: false }), ["agent", "region", "scope", "yes"]);
  assert.deepEqual(missingFlags({}, { agent, tty: true }), ["agent", "region", "scope", "yes"]);
  assert.deepEqual(missingFlags({ agents: ["claude"], region: "eu", scope: "project", yes: true }, { agent, tty: false }), []);
  assert.deepEqual(missingFlags({ agents: ["claude"], region: "eu", scope: "project", dryRun: true }, { agent, tty: false }), []);
  assert.deepEqual(missingFlags({ agents: ["claude"], yes: true }, { agent, tty: false }), ["region", "scope"]);
});

test("missingFlags: --region whenever the wizard can't ask, and --yes too without a terminal", () => {
  assert.deepEqual(missingFlags({}, { tty: false }), ["region", "yes"]);
  assert.deepEqual(missingFlags({ yes: true }, { tty: false }), ["region"]);
  assert.deepEqual(missingFlags({ region: "us", yes: true }, { tty: false }), []);
  assert.deepEqual(missingFlags({ region: "us", dryRun: true }, { tty: false }), ["yes"]);
  // A person at a terminal is asked, unless --yes says not to
  assert.deepEqual(missingFlags({}, { tty: true }), []);
  assert.deepEqual(missingFlags({ dryRun: true }, { tty: true }), []);
  assert.deepEqual(missingFlags({ yes: true }, { tty: true }), ["region"]);
  assert.deepEqual(missingFlags({ yes: true, region: "eu" }, { tty: true }), []);
});

test("missingFlagsMessage names the agent and lists only the missing flags", () => {
  const message = missingFlagsMessage(["region", "scope"], { agent: { id: "codex" }, ids, names });
  assert.match(message, /^Codex started this setup, so the wizard can't ask questions\. Ask the user,/);
  assert.match(message, /--region <us\|eu> .*Don't guess: EU accounts need eu\./);
  assert.match(message, /--scope <global\|project>/);
  assert.doesNotMatch(message, /--agent <id>|--yes /);
  assert.match(message, /For example: npx -y @honeybadger-io\/wizard@latest --agent codex --region <us\|eu> --scope global --yes$/);

  const unknown = missingFlagsMessage(["agent"], { agent: { id: undefined }, ids, names });
  assert.match(unknown, /^A coding agent started this setup/);
  assert.match(unknown, new RegExp(`The agents to set up: ${ids.join(", ")}\\.`));
  assert.match(unknown, /--agent <id> --region <us\|eu>/);

  const script = missingFlagsMessage(["region", "yes"], { ids, names });
  assert.match(script, /^This setup has no terminal, so the wizard can't ask questions\. Run it again with these flags:/);
  assert.match(script, /For example: npx -y @honeybadger-io\/wizard@latest --region <us\|eu> --yes$/);

  assert.equal(missingFlagsMessage(["region"], { tty: true, ids, names }),
    "With --yes the wizard doesn't ask questions, so it needs your account's region. Run it again with --region us or --region eu.");
});

test("nextSteps tells the agent what was installed and what to do next", () => {
  const text = nextSteps({ agents: "Claude Code", project: false, region: "eu", pending: false, prompt: prompt("eu") });
  assert.equal(text.split("\n")[0], "Honeybadger's skills and MCP server are installed for Claude Code, for all projects, in the EU region.");
  assert.match(text, /usually load only in a new session, so assume this session doesn't have them\./);
  assert.match(text, /follow https:\/\/docs\.honeybadger\.io\/agent-setup\.md\./);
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
});

test("an agent missing flags gets them listed and exit 2, before anything runs", () => {
  const result = run([], { env: { CLAUDECODE: "1" } });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /^Claude Code started this setup/);
  for (const flag of ["--agent <id>", "--region <us|eu>", "--scope <global|project>", "--yes"]) assert.ok(result.stderr.includes(flag), flag);
  assert.doesNotMatch(result.stdout, /Honeybadger setup/);
});

test("without a terminal or an agent, --yes still needs --region", () => {
  const result = run(["--yes", "--agent", "other"]);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /^This setup has no terminal/);
  assert.match(result.stderr, /--region <us\|eu>/);
  assert.doesNotMatch(result.stderr, /--yes  /);
});

test("without a terminal or an agent, --region and --yes keep the defaults for scope and agents", () => {
  const result = run(["--yes", "--region", "us", "--dry-run", "--agent", "other"]);
  assert.equal(result.status, 0, result.out);
  assert.match(result.out, /Dry run: nothing was changed\./);
});

test("an agent's dry run needs no --yes, asks nothing and shows no command to start an agent", () => {
  const result = run(["--agent", "other", "--region", "eu", "--scope", "global", "--dry-run"], { env: { CODEX_THREAD_ID: "x" } });
  assert.equal(result.status, 0, result.out);
  assert.match(result.out, /eu-mcp\.honeybadger\.io/);
  assert.match(result.out, /Dry run: nothing was changed\./);
  assert.doesNotMatch(result.out, /Start your agent|Start your other agent/);
});

test("an agent run installs, never starts an agent, and ends with the next steps", { skip: process.platform === "win32" }, () => {
  // Stand-ins: npx for the skills CLI, and an OpenCode that records being started.
  const bin = tmp();
  const started = join(bin, "started");
  writeFileSync(join(bin, "npx"), "#!/bin/sh\nexit 0\n");
  writeFileSync(join(bin, "opencode"), `#!/bin/sh\ntouch ${JSON.stringify(started)}\nexit 0\n`);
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
  writeFileSync(join(bin, "agy"), `#!/bin/sh\ntouch ${JSON.stringify(started)}\nexit 0\n`);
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
