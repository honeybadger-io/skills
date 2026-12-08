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
 * and with claude a stand-in Claude Code.
 */
function runTty(args, steps, { app = true, git = true, dirty = false, claude = false, env: extra = {} } = {}) {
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
  for (const name of ["npx", "opencode"]) chmodSync(join(bin, name), 0o755);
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
const QUESTIONS = [["Which Honeybadger region", ENTER], ["all your projects, or just this one", ENTER], ["Which agents should get Honeybadger", ENTER]];

test("a person answers the questions and sees the summary before the confirm", { skip }, () => {
  const result = runTty([], [...QUESTIONS, ["Proceed with installation\\?", CTRL_C]]);
  assert.match(result.out, /Installation summary/);
  assert.match(result.out, /Installing the Honeybadger skills for OpenCode/);
  assert.match(result.out, /After installing, you need to:/);
  assert.match(result.out, /- Log in to Honeybadger in your browser the first time a session uses the MCP server\./);
  assert.match(result.out, /Then: add Honeybadger to this app\. The wizard offers to start OpenCode to do it\./);
  assert.match(result.out, /Setup cancelled\./);
  assert.ok(!result.started, "started OpenCode");
});

test("a person's --dry-run asks the questions, warns about uncommitted changes without asking, and installs nothing", { skip }, () => {
  const result = runTty(["--dry-run"], [...QUESTIONS, ["Dry run: nothing was changed\\.", ""]], { dirty: true });
  assert.match(result.out, /You have uncommitted changes\./);
  assert.doesNotMatch(result.out, /Continue anyway\?|Proceed with installation\?/);
  assert.match(result.out, /Start your agent with/);
  assert.equal(result.status, 0);
  assert.ok(!result.started, "started OpenCode");
});

test("a person's --tools-only run installs without offering to start an agent", { skip }, () => {
  const result = runTty(["--tools-only"], [...QUESTIONS, ["Proceed with installation\\?", ENTER], ["are installed", ""]]);
  assert.match(result.out, /Then: nothing else\./);
  assert.match(result.out, /Honeybadger's skills and MCP server are installed\. Start a new session of your agent to load them\. To add Honeybadger to this app, ask it to use the honeybadger-get-started skill\./);
  assert.equal(result.out.match(/Start a new session/g).length, 1);
  assert.doesNotMatch(result.out, /Start OpenCode|uncommitted/);
  assert.equal(result.status, 0);
  assert.ok(!result.started, "started OpenCode");
});

test("outside an app and a git repo, a person's global run installs and says to run the wizard from the app", { skip }, () => {
  const result = runTty([], [...QUESTIONS, ["Proceed with installation\\?", ENTER], ["are installed", ""]], { app: false, git: false });
  assert.doesNotMatch(result.out, /doesn't look like an app directory\.\n|Set up Honeybadger for this project anyway/);
  assert.match(result.out, /Then: nothing else, because this doesn't look like an app directory\./);
  assert.match(result.out, /Honeybadger's skills and MCP server are installed\. Start a new session of your agent to load them\. To add Honeybadger to an app, run the wizard again from the app's directory\./);
  assert.ok(!result.started, "started OpenCode");
});

test("a person's --dry-run --yes prints the plan to them", { skip }, () => {
  const result = runTty(["--dry-run", "--yes", "--agent", "opencode", "--region", "us", "--scope", "global"], [["Nothing was installed\\.", ""]]);
  assert.match(result.out, /After installing, you need to:/);
  assert.match(result.out, /Then: add Honeybadger to this app\. The wizard starts OpenCode to do it\./);
  assert.match(result.out, /To install it, run this in .*app:\r?\n  npx -y @honeybadger-io\/wizard@\S+ --agent opencode --region us --scope global --yes/);
  assert.doesNotMatch(result.out, /Show the user/);
  assert.ok(!result.started, "started OpenCode");
});

test("inside Antigravity CLI, which runs commands in a terminal, the wizard lists flags instead of asking", { skip }, () => {
  const result = runTty([], [["started the wizard", ""]], { env: { ANTIGRAVITY_AGENT: "1" } });
  assert.match(result.out, /Antigravity CLI started the wizard, so it can't ask questions\./);
  assert.doesNotMatch(result.out, /Which Honeybadger region/);
  assert.equal(result.status, 2);
});

test("--no-input at a terminal never asks: without an agent it lists the missing flags", { skip }, () => {
  const result = runTty(["--no-input", "--region", "us", "--scope", "global"], [["Run it again", ""]]);
  assert.match(result.out, /With --no-input the wizard doesn't ask questions\. Run it again with this flag:/);
  assert.match(result.out, /--agent <id> /);
  assert.doesNotMatch(result.out, /Which agents|Honeybadger setup/);
  assert.equal(result.status, 2);
});

test("--no-input --yes at a terminal installs and never starts an agent", { skip }, () => {
  const result = runTty(["--no-input", "--yes", "--agent", "opencode", "--region", "us", "--scope", "global"], [["are installed", ""]]);
  // --no-input can't ask, so the run is worded for an agent and ends with the next steps
  assert.match(result.out, /Then: add Honeybadger to this app\. After installing, follow https:\/\/docs\.honeybadger\.io\/agent-setup\.md\./);
  assert.match(result.out, /Next steps:/);
  assert.doesNotMatch(result.out, /Start your agent with/);
  assert.doesNotMatch(result.out, /Start OpenCode to add|Starting OpenCode/);
  assert.equal(result.status, 0);
  assert.ok(!result.started, "started OpenCode");
});

test("in CI, a terminal run doesn't ask", { skip }, () => {
  const result = runTty([], [["Run it again", ""]], { env: { CI: "1" } });
  assert.match(result.out, /^In CI the wizard doesn't ask questions\. Run it again with these flags:/m);
  assert.doesNotMatch(result.out, /Which Honeybadger region/);
  assert.equal(result.status, 2);
});

test("a person's --dry-run of a project outside an app warns without asking", { skip }, () => {
  const result = runTty(["--dry-run", "--agent", "opencode", "--region", "us", "--scope", "project"], [["Dry run: nothing was changed\\.", ""]], { app: false });
  assert.match(result.out, /This doesn't look like an app directory\./);
  assert.doesNotMatch(result.out, /Set up Honeybadger for this project anyway\?/);
  assert.equal(result.status, 0);
});

test("--yes at a terminal starts the agent, so the tests that say it didn't can fail", { skip }, () => {
  const result = runTty(["--yes", "--agent", "opencode", "--region", "us", "--scope", "global"], [["Starting OpenCode", ""]]);
  assert.ok(result.started, `didn't start OpenCode:\n${result.out}`);
});

test("a person setting up Claude Code isn't told to restart it in the summary", { skip }, () => {
  const result = runTty(["--dry-run", "--agent", "claude", "--region", "us", "--scope", "global"], [["Dry run: nothing was changed\\.", ""]], { claude: true });
  assert.match(result.out, /Installing the Honeybadger plugin in Claude Code/);
  assert.doesNotMatch(result.out, /restart it to load/);
});

test("in a git repo with no app file, a person is offered an agent, but not by default", { skip }, () => {
  const result = runTty([], [...QUESTIONS, ["Proceed with installation\\?", ENTER], ["Start OpenCode to add Honeybadger to this app\\?", ENTER],
    ["are installed", ""]], { app: false, dirty: true });
  assert.match(result.out, /Then: the wizard asks whether to start an agent to add Honeybadger here\./);
  assert.match(result.out, /Yes \/ ● No/);
  // Saying no runs no uncommitted-changes check
  assert.doesNotMatch(result.out, /uncommitted/);
  assert.match(result.out, /Start your agent with/);
  // The box says how to start the agent, so there's no new-session line
  assert.match(result.out, /Honeybadger's skills and MCP server are installed\./);
  assert.doesNotMatch(result.out, /Start a new session/);
  assert.ok(!result.started, "started OpenCode");
});

test("in a git repo with no app file, --yes can't ask, so it's not taken for an app", { skip }, () => {
  const result = runTty(["--yes", "--agent", "opencode", "--region", "us", "--scope", "global"], [["are installed", ""]], { app: false });
  assert.match(result.out, /Then: nothing else, because this doesn't look like an app directory\./);
  assert.match(result.out, /To add Honeybadger to an app, run the wizard again from the app's directory\./);
  assert.doesNotMatch(result.out, /Start OpenCode to add|Starting OpenCode/);
  assert.ok(!result.started, "started OpenCode");
});

test("the closing heading names up to three agents, and more as one of your agents", { skip }, () => {
  const steps = [["Which Honeybadger region", ENTER], ["all your projects, or just this one", ENTER], ["Dry run: nothing was changed\\.", ""]];
  const three = runTty(["--dry-run", "--agent", "cursor", "--agent", "antigravity", "--agent", "other"], steps);
  assert.match(three.out, /Start Cursor, Antigravity CLI, or your other agent in this directory and ask/);
  // Antigravity's login is in the summary's list, not repeated in the box
  assert.match(three.out, /- In Antigravity CLI, type \/mcp, select honeybadger and choose Authenticate\./);
  assert.doesNotMatch(three.out, /choose Authenticate to log in to Honeybadger/);
  const four = runTty(["--dry-run", "--agent", "cursor", "--agent", "gemini", "--agent", "amp", "--agent", "other"], steps);
  assert.match(four.out, /Start one of your agents in this directory and ask/);
  assert.doesNotMatch(four.out, /Start Cursor/);
});

const LEFT = "\x1b[D";

test("in a git repo with no app file, starting an agent checks for uncommitted changes first", { skip }, () => {
  const start = [...QUESTIONS, ["Proceed with installation\\?", ENTER], ["Start OpenCode to add Honeybadger to this app\\?", LEFT + ENTER]];
  // No at the warning: no agent, and the run ends as if they'd said no to starting one
  const declined = runTty([], [...start, ["Continue anyway\\?", ENTER], ["are installed", ""]], { app: false, dirty: true });
  assert.match(declined.out, /You have uncommitted changes\. Your agent will edit files here/);
  assert.match(declined.out, /notes\.md/);
  assert.match(declined.out, /Start your agent with/);
  assert.match(declined.out, /Honeybadger's skills and MCP server are installed\./);
  assert.doesNotMatch(declined.out, /Start a new session/);
  assert.ok(!declined.started, "started OpenCode");
  // Yes at the warning starts it
  const accepted = runTty([], [...start, ["Continue anyway\\?", LEFT + ENTER], ["Starting OpenCode", ""]], { app: false, dirty: true });
  assert.ok(accepted.started, `didn't start OpenCode:\n${accepted.out}`);
});

test("in a git repo with no app file, the summary says the wizard asks only when it will", { skip }, () => {
  // --tools-only: nothing comes next
  const tools = runTty(["--tools-only"], [...QUESTIONS, ["Proceed with installation\\?", ENTER], ["are installed", ""]], { app: false });
  assert.match(tools.out, /Then: nothing else\./);
  assert.doesNotMatch(tools.out, /the wizard asks whether to start an agent|Start OpenCode to add/);
  // Only Amp, which the wizard can't start: it shows how to start an agent instead
  const amp = runTty(["--agent", "amp"], [["Which Honeybadger region", ENTER], ["all your projects, or just this one", ENTER],
    ["Proceed with installation\\?", ENTER], ["Almost done", ""]], { app: false });
  assert.match(amp.out, /Then: add Honeybadger to this app\. The wizard shows how to start your agent to do it\./);
  assert.doesNotMatch(amp.out, /the wizard asks whether to start an agent|to add Honeybadger to this app\?/);
  assert.match(amp.out, /Start your agent with|in this directory and ask/);
});
