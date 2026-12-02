import spawn from "cross-spawn";
import { addMcpServer, commandEnv, removeMcpServer } from "./install.js";

const running = new Set();

/** Stops the commands exec is running. */
export function stopRunning() {
  for (const child of running) stop(child, "SIGTERM");
}

/**
 * Stops child and the processes it started. On Linux, npx runs its command through dash, which doesn't pass
 * SIGTERM on, so stopping npx alone leaves the install running.
 */
function stop(child, signal) {
  if (!child.group) return child.kill(signal);
  try {
    if (process.platform === "win32") {
      spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" }).on("error", () => {});
    } else {
      // A group's leader: -pid is the command and everything it started
      process.kill(-child.pid, signal);
    }
  } catch {
    child.kill(signal);
  }
}

/** How long an install step may run before the wizard stops it. */
export const STEP_TIMEOUT = 2 * 60_000;

// How long to wait for a command's output to end after it exits. A process it left running can hold the
// output open, and Node waits for that before it reports the command closed.
const CLOSE_GRACE = 1000;

/**
 * Runs a command and resolves { status, signal, stdout, stderr, error }; it never rejects. Not spawn.sync:
 * that blocks the event loop, so a spinner would never draw while the command runs.
 *
 * With timeout (in ms), a command still running then is stopped, and error says so. exec doesn't wait for it
 * to end: a stuck command can ignore SIGTERM.
 */
export function exec(bin, args, { env, cwd, timeout, group = false } = {}) {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let child;
    let timer;
    let grace;
    const finish = (result) => {
      clearTimeout(timer);
      clearTimeout(grace);
      running.delete(child);
      resolve({ status: null, signal: null, ...result, stdout, stderr });
    };
    try {
      // With group, its own process group, so stop() reaches what it starts. On Windows taskkill does that
      // instead, and detached would open a console.
      child = spawn(bin, args, { env, cwd, stdio: ["ignore", "pipe", "pipe"], detached: group && process.platform !== "win32" });
      child.group = group;
    } catch (error) {
      return finish({ error });
    }
    child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
    running.add(child);
    child.on("error", (error) => finish({ error }));
    child.on("exit", (status, signal) => {
      // The command finished: only the wait for its output is left
      clearTimeout(timer);
      grace = setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
        finish({ status, signal });
      }, CLOSE_GRACE);
    });
    child.on("close", (status, signal) => finish({ status, signal }));
    if (timeout) {
      timer = setTimeout(() => {
        // SIGKILL: a command this late is stuck, and one that ignores SIGTERM would keep changing files
        stop(child, "SIGKILL");
        // Its output may still be held open, which would otherwise keep the wizard from exiting
        child.unref();
        child.stdout.destroy();
        child.stderr.destroy();
        const error = new Error(`\`${[bin, ...args].join(" ")}\` didn't finish in ${seconds(timeout)}.`);
        finish({ error: Object.assign(error, { code: "ETIMEDOUT" }) });
      }, timeout);
    }
  });
}

const seconds = (ms) => (ms % 60_000 === 0 ? `${ms / 60_000} minute${ms === 60_000 ? "" : "s"}` : `${ms / 1000} second${ms === 1000 ? "" : "s"}`);

/** Runs a step. Returns the paths it wrote, if it says. */
export async function runStep(step, { timeout = STEP_TIMEOUT } = {}) {
  if (step.cmd) {
    const [bin, ...rest] = step.cmd;
    const result = await exec(bin, rest, { env: commandEnv(bin, step.env), cwd: step.cwd, timeout, group: true });
    // Both streams: the skills CLI prints its errors on stdout
    const output = [result.stderr, result.stdout].map((text) => (text ?? "").trim()).filter(Boolean).join("\n");
    if (result.error) {
      if (output) result.error.message += `\n${output}`;
      throw result.error;
    }
    if (result.status !== 0) {
      throw new Error(`\`${step.cmd.join(" ")}\` failed${output ? `:\n${output}` : "."}`);
    }
    return step.writes ?? [];
  } else if (step.mcp && step.remove) {
    removeMcpServer(step.mcp, step.name, { local: step.local, cwd: step.cwd });
  } else if (step.mcp) {
    return addMcpServer(step.mcp, step.name, step.url, { local: step.local, cwd: step.cwd });
  }
  return [];
}

/**
 * Runs the steps in order. Returns:
 *   written   - the paths the steps wrote
 *   skipped   - commands for the user to run: those of optional steps that failed, and of the later steps
 *               in their groups, which the wizard then left out
 *   error     - set if a required step failed; the steps after it didn't run
 *   cancelled - true if the wizard got SIGINT, SIGTERM or SIGHUP; the steps after that didn't run
 *
 * When stdin and stdout are both terminals, Ctrl-C doesn't come back here: the spinner reads it as a key and
 * exits the process. Otherwise Ctrl-C is a SIGINT. Either way the running command is stopped and the exit
 * code is 130.
 *
 * A failed step with ignoreFailure is passed over silently.
 *
 * ui draws progress: start(title), stop(title), error(title), clear(), and warn(err, commands) for an
 * optional step that failed.
 */
export async function execute(steps, { run = runStep, ui, signals = process, stop = stopRunning }) {
  const failed = new Set();
  const written = [];
  const skipped = [];
  // The stopped command fails; that failure isn't the step's.
  let interrupted = false;
  const interrupt = () => {
    interrupted = true;
    stop();
  };
  // clack's spinner exits with 0 on Ctrl-C, which would leave the command running and look like success.
  const exit = () => {
    stop();
    signals.exitCode = 130;
  };
  // The command is in its own process group, so a signal from the terminal reaches only the wizard
  const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"];
  for (const signal of SIGNALS) signals.on(signal, interrupt);
  signals.on("exit", exit);
  try {
    for (const [i, step] of steps.entries()) {
      if (step.group && failed.has(step.group)) continue;
      ui.start(step.title);
      let error;
      try {
        written.push(...((await run(step)) ?? []));
      } catch (err) {
        error = err;
      }
      // What a failed add-mcp step wrote before it failed
      if (error?.written) written.push(...error.written);
      if (interrupted) {
        ui.clear();
        return { written, skipped, cancelled: true };
      }
      if (!error) {
        ui.stop(step.title);
      } else if (step.ignoreFailure) {
        ui.clear();
      } else if (step.optional) {
        ui.error(step.title);
        // The rest of its group depends on it
        const later = step.group ? steps.slice(i + 1).filter((later) => later.group === step.group) : [];
        if (step.group) failed.add(step.group);
        // add-mcp steps carry the CLI command that does the same, for the user to run
        const todo = [step, ...later].map((step) => step.cmd ?? step.command).filter(Boolean);
        skipped.push(...todo);
        ui.warn(error, todo);
      } else {
        ui.error(step.title);
        return { written, skipped, error };
      }
    }
  } finally {
    for (const signal of SIGNALS) signals.off(signal, interrupt);
    signals.off("exit", exit);
  }
  return { written, skipped };
}
