import * as p from "@clack/prompts";

/**
 * Shows the progress of one step at a time: start(title), stop(title), error(title), clear().
 *
 * In a terminal it's a clack spinner. Otherwise it prints each title once: clack only stops animating when
 * CI is exactly "true", so piped to a file a spinner would write every frame.
 */
export function progress({ tty = process.stdout.isTTY, spinner = p.spinner, log = p.log } = {}) {
  if (tty) {
    let spin;
    return {
      start: (title) => {
        spin = spinner();
        spin.start(title);
      },
      stop: (title) => spin.stop(title),
      error: (title) => spin.error(title),
      clear: () => spin.clear(),
    };
  }
  return {
    start: (title) => log.step(title),
    stop: () => {},
    error: (title) => log.error(title),
    clear: () => {},
  };
}
