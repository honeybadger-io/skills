#!/usr/bin/env node
import { SKILLS_CLI_NODE, nodeAtLeast } from "../src/agents.js";

// Before anything else loads: the wizard's dependencies and the skills CLI need this Node.
if (nodeAtLeast(SKILLS_CLI_NODE)) {
  const { main } = await import("../src/main.js");
  process.exitCode = await main(process.argv.slice(2));
} else {
  const [major, minor] = SKILLS_CLI_NODE.split(".");
  console.error(`The Honeybadger wizard needs Node ${major}.${minor} or later. This is Node ${process.versions.node}.`);
  process.exitCode = 1;
}
