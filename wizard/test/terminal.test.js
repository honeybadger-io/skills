// A person's runs, in a pseudo-terminal: Python's pty module drives the wizard, sending each key once the prompt
// it answers is on screen.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { AGENT_SIGNS } from "../src/agent-run.js";

const tmp = () => mkdtempSync(join(tmpdir(), "hb-wizard-tty-"));
const wizard = fileURLToPath(new URL("../bin/wizard.js", import.meta.url));

const DRIVER = String.raw`
import json, os, pty, re, select, sys, time, fcntl, termios, struct
spec = json.loads(sys.argv[1])
pid, fd = pty.fork()
if pid == 0:
    os.chdir(spec["cwd"])
    os.execve(spec["argv"][0], spec["argv"], spec["env"])
fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", 50, 200, 0, 0))
raw = b""
def text():
    return re.sub(r"\x1b\[[0-9;?]*[A-Za-z]", "", raw.decode(errors="replace"))
def read(until, timeout):
    global raw
    end = time.time() + timeout
    while time.time() < end:
        if until and until():
            return True
        r, _, _ = select.select([fd], [], [], 0.1)
        if r:
            try:
                chunk = os.read(fd, 65536)
            except OSError:
                return False
            if not chunk:
                return False
            raw += chunk
    return False
seen = 0
for pattern, key in spec["steps"]:
    def found():
        global seen
        m = re.compile(pattern).search(text(), seen)
        if m:
            seen = m.end()
        return bool(m)
    if not read(found, 30):
        print(json.dumps({"out": text(), "status": None, "waiting": pattern}))
        sys.exit(0)
    if key:
        time.sleep(0.2)
        try:
            os.write(fd, key.encode())
        except OSError:
            pass
read(None, 30)
_, status = os.waitpid(pid, 0)
print(json.dumps({"out": text(), "status": os.waitstatus_to_exitcode(status)}))
`;

// Pseudo-terminals need Python and a system that has them; some sandboxes don't.
const python = spawnSync("python3", ["-c", "import pty; pty.openpty()"]);
const skip = process.platform === "win32" || python.status !== 0 ? "needs python3 and a pseudo-terminal" : false;

/**
 * Runs the wizard in a pseudo-terminal in a throwaway home. steps are [pattern, key] pairs. With app, cwd is a
 * committed git repo (unless git is false) with package.json. bin holds a stand-in npx and OpenCode, so a run can install and start one,
 * and with claude a stand-in Claude Code. bins are more stand-in CLIs that do nothing.
 */
function runTty(args, steps, { app = true, git = true, dirty = false, claude = false, bins = [], env: extra = {} } = {}) {
  const home = tmp();
  const cwd = join(home, "app");
  mkdirSync(cwd);
  const bin = join(home, "bin");
  mkdirSync(bin);
  symlinkSync(process.execPath, join(bin, "node"));
  const gitBin = process.env.PATH.split(delimiter).map((d) => join(d, "git")).find((file) => existsSync(file));
  if (gitBin) symlinkSync(gitBin, join(bin, "git"));
  writeFileSync(join(bin, "npx"), "#!/bin/sh\nexit 0\n");
  writeFileSync(join(bin, "opencode"), `#!/bin/sh\n: > ${JSON.stringify(join(home, "started"))}\nexit 0\n`);
  for (const name of bins) writeFileSync(join(bin, name), "#!/bin/sh\nexit 0\n");
  for (const name of ["npx", "opencode", ...bins]) chmodSync(join(bin, name), 0o755);
  if (claude) {
    // Claude Code's plugin and marketplace lists, empty
    writeFileSync(join(bin, "claude"), "#!/bin/sh\necho '[]'\n");
    chmodSync(join(bin, "claude"), 0o755);
  }
  if (app) writeFileSync(join(cwd, "package.json"), "{}");
  // Uncommitted work in a repo with no app file
  if (!app && dirty) writeFileSync(join(cwd, "notes.md"), "draft\n");
  const gitEnv = { HOME: home, PATH: bin, GIT_CONFIG_NOSYSTEM: "1" };
  if (git) {
    spawnSync("git", ["init", "-q"], { cwd, env: gitEnv });
    spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-am", "init"],
      { cwd, env: gitEnv });
  }
  if (git && app && !dirty) {
    spawnSync("git", ["add", "-A"], { cwd, env: gitEnv });
    spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "commit.gpgsign=false", "commit", "-q", "-m", "app"], { cwd, env: gitEnv });
  }
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !AGENT_SIGNS.includes(key) && key !== "CI" && key !== "HONEYBADGER_WIZARD_MARKETPLACE")),
    HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: join(home, ".config"), XDG_DATA_HOME: join(home, ".local", "share"),
    XDG_CACHE_HOME: join(home, ".cache"), PATH: bin, TERM: "xterm", ...extra,
  };
  const spec = { cwd, argv: [process.execPath, wizard, ...args], env, steps };
  const result = spawnSync("python3", ["-c", DRIVER, JSON.stringify(spec)], { encoding: "utf8", timeout: 120_000 });
  assert.ok(result.stdout, `the pseudo-terminal driver failed:\n${result.stderr}`);
  const parsed = JSON.parse(result.stdout);
  assert.equal(parsed.waiting, undefined, `never saw ${parsed.waiting}:\n${parsed.out}`);
  return { ...parsed, started: existsSync(join(home, "started")) };
}

const ENTER = "\r";
const CTRL_C = "\x03";
const QUESTIONS = [["Which Honeybadger region", ENTER], ["Install the skills and MCP server for all your projects, or just this one", ENTER], ["Which agents should get the skills and MCP server", ENTER]];

test("a person answers the questions and sees the summary before the confirm", { skip }, () => {
  const result = runTty([], [...QUESTIONS, ["Proceed with installation\\?", CTRL_C]]);
  assert.match(result.out, /Installation summary/);
  assert.match(result.out, /Installing the Honeybadger skills for OpenCode/);
  assert.match(result.out, /After installing, you need to:/);
  assert.match(result.out, /- Log in to Honeybadger in your browser when your agent first uses the MCP server\./);
  // The wizard asks about starting an agent right after installing, so the summary doesn't say it will
  assert.doesNotMatch(result.out, /Then:/);
  assert.match(result.out, /Setup cancelled\. Nothing was installed\./);
  // A dry run asks nothing after the summary, so it says what would come next
  const dry = runTty(["--dry-run"], [...QUESTIONS, ["Dry run: nothing was installed\\.", ""]]);
  assert.match(dry.out, /Then the wizard would offer to start OpenCode to add Honeybadger to this app\./);
  // The dry run says how to install for real, and shows no boxes for steps it didn't reach
  assert.match(dry.out, /Dry run: nothing was installed\. Run the wizard again without --dry-run to install\./);
  const two = runTty(["--dry-run", "--agent", "opencode", "--agent", "claude", "--region", "us", "--scope", "global"],
    [["Dry run: nothing was installed\\.", ""]], { claude: true });
  assert.match(two.out, /Then the wizard would offer to start one of your agents to add Honeybadger to this app\./);
  assert.ok(!result.started, "started OpenCode");
});

test("a person's --dry-run asks the questions, warns about uncommitted changes without asking, and installs nothing", { skip }, () => {
  const result = runTty(["--dry-run"], [...QUESTIONS, ["Dry run: nothing was installed\\.", ""]], { dirty: true });
  assert.match(result.out, /You have uncommitted changes\. An agent adding Honeybadger to this app will edit files here\. To review its edits separately, commit or stash your changes first\./);
  assert.doesNotMatch(result.out, /Continue anyway\?|Proceed with installation\?/);
  // Nothing was installed, so there's no box saying how to start an agent: the summary's Then: line covers it
  assert.match(result.out, /Then the wizard would offer to start OpenCode to add Honeybadger to this app\./);
  assert.doesNotMatch(result.out, /in this directory and ask/);
  assert.equal(result.status, 0);
  assert.ok(!result.started, "started OpenCode");
});

test("a person's --tools-only run installs without offering to start an agent", { skip }, () => {
  const result = runTty(["--tools-only"], [...QUESTIONS, ["Proceed with installation\\?", ENTER], ["are installed", ""]]);
  // Nothing comes next, so the summary has no Then: line
  assert.doesNotMatch(result.out, /Then:/);
  // They asked for only the skills and MCP server, so nothing about adding Honeybadger to the app
  // The ending names the one agent set up
  assert.match(result.out, /Honeybadger's skills and MCP server are installed\. Start a new OpenCode session to load them\.\r?\n/);
  assert.doesNotMatch(result.out, /get-started skill/);
  assert.equal(result.out.match(/Start a new OpenCode session/g).length, 1);
  assert.doesNotMatch(result.out, /Start OpenCode|uncommitted/);
  assert.equal(result.status, 0);
  assert.ok(!result.started, "started OpenCode");
});

test("outside an app and a git repo, a person's global run installs and says to use the skill in the app", { skip }, () => {
  const result = runTty([], [...QUESTIONS, ["Proceed with installation\\?", ENTER], ["are installed", ""]], { app: false, git: false });
  assert.doesNotMatch(result.out, /doesn't look like an app directory\.\n|for this project anyway/);
  // The closing message says what to do next, so the summary has no Then: line
  assert.doesNotMatch(result.out, /Then:/);
  assert.match(result.out, /Honeybadger's skills and MCP server are installed\. Start a new OpenCode session to load them\. To add Honeybadger to an app, start a new agent session in the app's directory and ask it to use the honeybadger-get-started skill\./);
  assert.ok(!result.started, "started OpenCode");
});

test("a person's --dry-run --yes prints the plan to them", { skip }, () => {
  const result = runTty(["--dry-run", "--yes", "--agent", "opencode", "--region", "us", "--scope", "global"], [["Nothing was installed\\.", ""]]);
  assert.match(result.out, /After installing, you need to:/);
  assert.match(result.out, /Then the wizard would start OpenCode to add Honeybadger to this app\./);
  assert.match(result.out, /To install, run this in .*app:\r?\n  npx -y @honeybadger-io\/wizard@\S+ --agent opencode --region us --scope global --yes/);
  assert.doesNotMatch(result.out, /Show the user/);
  assert.ok(!result.started, "started OpenCode");
});

test("inside Antigravity CLI, which runs commands in a terminal, the wizard lists flags instead of asking", { skip }, () => {
  const result = runTty([], [["is running the wizard", ""]], { env: { ANTIGRAVITY_AGENT: "1" } });
  assert.match(result.out, /Antigravity CLI is running the wizard\. Ask the user, then run it again with/);
  assert.doesNotMatch(result.out, /Which Honeybadger region/);
  assert.equal(result.status, 2);
});

test("--no-input at a terminal never asks: without an agent it lists the missing flags", { skip }, () => {
  const result = runTty(["--no-input", "--region", "us", "--scope", "global"], [["needs this flag", ""]]);
  assert.match(result.out, /^--no-input needs this flag:/m);
  assert.match(result.out, /--agent <id> /);
  assert.doesNotMatch(result.out, /Which agents|Honeybadger setup/);
  assert.equal(result.status, 2);
});

test("--no-input --yes at a terminal installs and never starts an agent", { skip }, () => {
  const result = runTty(["--no-input", "--yes", "--agent", "opencode", "--region", "us", "--scope", "global"], [["are installed", ""]]);
  // --no-input can't ask, so the run is worded for an agent and ends with the next steps
  // The next steps say what comes next, so the summary has no Then: line
  assert.doesNotMatch(result.out, /Then/);
  assert.match(result.out, /Next steps:/);
  assert.doesNotMatch(result.out, /Start your agent with/);
  assert.doesNotMatch(result.out, /Start OpenCode to add|Starting OpenCode/);
  assert.equal(result.status, 0);
  assert.ok(!result.started, "started OpenCode");
});

test("in CI, a terminal run doesn't ask", { skip }, () => {
  const result = runTty([], [["needs these flags", ""]], { env: { CI: "1" } });
  assert.match(result.out, /^In CI, the wizard needs these flags:/m);
  assert.doesNotMatch(result.out, /Which Honeybadger region/);
  assert.equal(result.status, 2);
});

test("a person's --dry-run of a project outside an app warns without asking", { skip }, () => {
  const result = runTty(["--dry-run", "--agent", "opencode", "--region", "us", "--scope", "project"], [["Dry run: nothing was installed\\.", ""]], { app: false });
  assert.match(result.out, /This doesn't look like an app directory\./);
  assert.doesNotMatch(result.out, /for this project anyway\?/);
  assert.equal(result.status, 0);
});

test("--yes at a terminal starts the agent, so the tests that say it didn't can fail", { skip }, () => {
  const result = runTty(["--yes", "--agent", "opencode", "--region", "us", "--scope", "global"], [["Starting OpenCode", ""]]);
  assert.ok(result.started, `didn't start OpenCode:\n${result.out}`);
});

test("a person setting up Claude Code isn't told to restart it in the summary", { skip }, () => {
  const result = runTty(["--dry-run", "--agent", "claude", "--region", "us", "--scope", "global"], [["Dry run: nothing was installed\\.", ""]], { claude: true });
  assert.match(result.out, /Installing the Honeybadger plugin in Claude Code/);
  assert.doesNotMatch(result.out, /restart it to load/);
});

test("in a git repo with no app file, a person is offered an agent, but not by default", { skip }, () => {
  const result = runTty([], [...QUESTIONS, ["Proceed with installation\\?", ENTER], ["No app found here\\. Start OpenCode to add Honeybadger to this project anyway\\?", ENTER],
    ["are installed", ""]], { app: false, dirty: true });
  assert.doesNotMatch(result.out, /Then:/);
  assert.match(result.out, /Yes \/ ● No/);
  // Saying no runs no uncommitted-changes check
  assert.doesNotMatch(result.out, /uncommitted/);
  // No means no agent here: no prompt, and the same ending as outside an app
  assert.doesNotMatch(result.out, /in this directory and ask|Use the honeybadger-get-started skill to set up/);
  assert.match(result.out, /Honeybadger's skills and MCP server are installed\. Start a new OpenCode session to load them\. To add Honeybadger to an app, start a new agent session in the app's directory and ask it to use the honeybadger-get-started skill\./);
  assert.ok(!result.started, "started OpenCode");
});

test("in a git repo with no app file, --yes can't ask, so it's not taken for an app", { skip }, () => {
  const result = runTty(["--yes", "--agent", "opencode", "--region", "us", "--scope", "global"], [["are installed", ""]], { app: false });
  assert.doesNotMatch(result.out, /Then:/);
  assert.match(result.out, /To add Honeybadger to an app, start a new agent session in the app's directory and ask it to use the honeybadger-get-started skill\./);
  assert.doesNotMatch(result.out, /Start OpenCode to add|Starting OpenCode/);
  assert.ok(!result.started, "started OpenCode");
});

test("the closing heading names up to three agents, and more as one of your agents", { skip }, () => {
  const steps = [["Which Honeybadger region", ENTER], ["Install the skills and MCP server for all your projects, or just this one", ENTER],
    ["Proceed with installation\\?", ENTER], ["Almost done", ""]];
  const three = runTty(["--agent", "cursor", "--agent", "antigravity", "--agent", "amp"], steps);
  assert.match(three.out, /Start a new Cursor, Antigravity CLI, or Amp session in this directory and ask/);
  // Each agent's login is under one item in the summary, so it's clear which applies to which
  assert.match(three.out, /- Log in to Honeybadger in each agent:/);
  assert.match(three.out, /- Antigravity CLI: type \/mcp, select honeybadger and choose Authenticate\./);
  assert.match(three.out, /- Cursor and Amp: log in from your browser when they first use the MCP server\./);
  assert.doesNotMatch(three.out, /log in in/);
  // Antigravity's login happens in its own session, so it's still shown after installing
  assert.match(three.out, /In Antigravity CLI, type \/mcp, select honeybadger and choose Authenticate to log in to Honeybadger\./);
  // Every step left is named: Amp's command, so it can't be taken for the prompt box, and Antigravity's login
  assert.match(three.out, /Almost done\. Run `amp mcp add honeybadger https:\/\/mcp\.honeybadger\.io\/mcp` and log in from Antigravity CLI\. Then start a new Cursor, Antigravity CLI, or Amp session here and give it the prompt above\./);
  // The other agent has no name, so the box doesn't name any
  const other = runTty(["--agent", "cursor", "--agent", "other"], steps);
  assert.match(other.out, /Start a new agent session in this directory and ask/);
  assert.match(other.out, /Almost done\. Add the MCP server to your other agent with the config before the prompt\. Then start a new agent session here and give it the prompt above\./);
  const four = runTty(["--agent", "cursor", "--agent", "gemini", "--agent", "amp", "--agent", "pi"], steps);
  assert.match(four.out, /Start a new agent session in this directory and ask/);
  assert.doesNotMatch(four.out, /Start a new Cursor/);
});

const LEFT = "\x1b[D";

test("in a git repo with no app file, starting an agent checks for uncommitted changes first", { skip }, () => {
  const start = [...QUESTIONS, ["Proceed with installation\\?", ENTER], ["No app found here\\. Start OpenCode to add Honeybadger to this project anyway\\?", LEFT + ENTER]];
  // No at the warning: no agent, and the run ends as if they'd said no to starting one
  const declined = runTty([], [...start, ["Continue anyway\\?", ENTER], ["are installed", ""]], { app: false, dirty: true });
  // No app file was found, so the warning says "this project"
  assert.match(declined.out, /You have uncommitted changes\. An agent adding Honeybadger to this project will edit files here\. To review its edits separately, commit or stash your changes first\./);
  assert.match(declined.out, /notes\.md/);
  assert.doesNotMatch(declined.out, /in this directory and ask/);
  assert.match(declined.out, /Honeybadger's skills and MCP server are installed\. Start a new OpenCode session to load them\. To add Honeybadger to an app, start a new agent session in the app's directory/);
  assert.ok(!declined.started, "started OpenCode");
  // Yes at the warning starts it
  const accepted = runTty([], [...start, ["Continue anyway\\?", LEFT + ENTER], ["Starting OpenCode", ""]], { app: false, dirty: true });
  assert.ok(accepted.started, `didn't start OpenCode:\n${accepted.out}`);
});

test("in a git repo with no app file, a dry run's summary says the wizard asks only when it will", { skip }, () => {
  const dry = ["Dry run: nothing was installed\\.", ""];
  const asks = runTty(["--dry-run"], [...QUESTIONS, dry], { app: false });
  assert.match(asks.out, /Then the wizard would ask whether to start an agent to add Honeybadger here\./);
  // --tools-only: nothing comes next
  const tools = runTty(["--dry-run", "--tools-only"], [...QUESTIONS, dry], { app: false });
  assert.doesNotMatch(tools.out, /Then:/);
  // Only Amp, which the wizard can't start: it shows how to start an agent instead
  const amp = runTty(["--dry-run", "--agent", "amp"], [["Which Honeybadger region", ENTER], ["Install the skills and MCP server for all your projects, or just this one", ENTER], dry], { app: false });
  assert.match(amp.out, /Then the wizard would show how to start your agent to add Honeybadger to this app\./);
  assert.doesNotMatch(amp.out, /the wizard would ask whether to start an agent/);
  // A real run with only Amp shows how to start it, and never asks
  const real = runTty(["--agent", "amp"], [["Which Honeybadger region", ENTER], ["Install the skills and MCP server for all your projects, or just this one", ENTER],
    ["Proceed with installation\\?", ENTER], ["Almost done", ""]], { app: false });
  assert.doesNotMatch(real.out, /Then the wizard|to add Honeybadger to this app\?/);
  assert.match(real.out, /Start a new Amp session in this directory and ask/);
});

test("a person who doesn't start their one agent gets the prompt to ask, and its login stays in the summary", { skip }, () => {
  const result = runTty(["--agent", "antigravity", "--region", "us", "--scope", "global"],
    [["Proceed with installation\\?", ENTER], ["Start Antigravity CLI to add Honeybadger to this app\\?", "\x1b[C" + ENTER], ["are installed", ""]],
    { bins: ["agy"] });
  assert.equal(result.status, 0, result.out);
  assert.match(result.out, /After installing, you need to:/);
  assert.match(result.out, /- Log in to Honeybadger in Antigravity CLI: type \/mcp, select honeybadger and choose Authenticate\./);
  assert.match(result.out, /Start a new Antigravity CLI session in this directory and ask/);
  // The login in Antigravity's own session is shown with the other leftover steps, before the start question
  assert.ok(result.out.indexOf("choose Authenticate to log in to Honeybadger") < result.out.indexOf("Start Antigravity CLI to add"), result.out);
  assert.match(result.out, /Use the honeybadger-get-started skill to set up Honeybadger in this project\./);
  assert.doesNotMatch(result.out, /agy --add-dir|Start your agent with/);
});

test("a person's ending names only what's left before a session: the Pi login command, not the browser login", { skip }, () => {
  const result = runTty(["--agent", "pi", "--tools-only"], [["Which Honeybadger region", ENTER],
    ["Install the skills and MCP server for all your projects, or just this one", ENTER], ["Proceed with installation\\?", ENTER], ["Almost done", ""]],
    { bins: ["pi"] });
  assert.equal(result.status, 0, result.out);
  assert.match(result.out, /Log in to Honeybadger in Pi by running/);
  assert.match(result.out, /Almost done\. Run `pi mcp login honeybadger`\. Then start a new Pi session to load the skills and MCP server\./);
  assert.doesNotMatch(result.out, /Finish the steps above/);
});

test("a person whose only agent's CLI is missing is told why, and which commands to run", { skip }, () => {
  // Claude Code isn't on the test PATH
  const result = runTty(["--agent", "claude", "--region", "us", "--scope", "global"], [["Almost done", ""]]);
  assert.equal(result.status, 0, result.out);
  const out = result.out.replace(/ *│\r?\n│ +/g, " ");
  assert.match(out, /The wizard can't install the plugin, because it can't find the `claude` command\. You need to run the commands below\./);
  assert.doesNotMatch(out, /The commands are shown after installing/);
  // The prompt's box comes last, so the ending doesn't say "above" for the commands
  assert.match(out, /Almost done\. Run the commands in the box before the prompt\. Then start a new Claude Code session here and give it the prompt above\./);
});

test("a person's dry run whose only agent's CLI is missing shows the commands the summary points to", { skip }, () => {
  // Claude Code isn't on the test PATH
  const result = runTty(["--agent", "claude", "--region", "us", "--scope", "global", "--dry-run"], [["Dry run", ""]]);
  assert.equal(result.status, 0, result.out);
  const out = result.out.replace(/ *│\r?\n│ +/g, " ");
  assert.match(out, /You need to run the commands below\./);
  assert.match(out, /Install the Honeybadger plugin in Claude Code by running/);
  assert.match(out, /claude plugin install honeybadger/);
  assert.match(out, /Dry run: nothing was installed\./);
});

test("a person's project setup outside an app asks first, and says nothing was installed when they say no", { skip }, () => {
  const result = runTty(["--agent", "opencode", "--region", "us", "--scope", "project"],
    [["Install the skills and MCP server for this project anyway\\?", ENTER], ["Nothing was installed", ""]], { app: false });
  assert.match(result.out, /Nothing was installed\. Run the wizard again from your app's directory\./);
  assert.equal(result.status, 0);
});

test("where no app file was found, the question with several agents says plain No, and a project ends with the wizard", { skip }, () => {
  // Two agents the wizard can start: the select form
  const several = runTty(["--agent", "opencode", "--agent", "claude", "--region", "us", "--scope", "global"],
    [["Proceed with installation\\?", ENTER], ["No app found here\\. Start an agent to add Honeybadger to this project anyway\\?", ENTER], ["are installed", ""]],
    { app: false, claude: true });
  assert.match(several.out, /● No\b/);
  assert.doesNotMatch(several.out, /I'll start one myself|in this directory and ask/);
  assert.ok(!several.started, "started OpenCode");
  // Project scope after the not-an-app warning: the wizard runs again in the app
  const project = runTty(["--agent", "opencode", "--region", "us", "--scope", "project"],
    [["for this project anyway\\?", LEFT + ENTER], ["Proceed with installation\\?", ENTER],
      ["No app found here\\. Start OpenCode to add Honeybadger to this project anyway\\?", ENTER], ["are installed", ""]], { app: false, git: false });
  assert.match(project.out, /Honeybadger's skills and MCP server are installed\. Start a new OpenCode session to load them\. To add Honeybadger to an app, run the wizard from your app's directory\./);
  assert.doesNotMatch(project.out, /in this directory and ask/);
});
