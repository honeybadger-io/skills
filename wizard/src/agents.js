import { tmpdir } from "node:os";

export const MCP_URLS = {
  us: "https://mcp.honeybadger.io/mcp",
  eu: "https://eu-mcp.honeybadger.io/mcp",
};

export const REPO = "honeybadger-io/skills";

// Where the plugin marketplaces and the skills CLI get this repo. Set it to a local checkout to install
// unreleased changes.
export function repoSource(env = process.env) {
  return env.HONEYBADGER_WIZARD_MARKETPLACE || REPO;
}

// pi install takes a URL or a path, not owner/repo.
export function piSource(env = process.env) {
  const source = repoSource(env);
  return source === REPO ? `https://github.com/${REPO}` : source;
}

// Pinned because it runs through npx.
export const SKILLS_CLI = "skills@1.7.6";
// The oldest Node it runs on (its engines field); on Node 20 it crashes at startup.
export const SKILLS_CLI_NODE = "22.20.0";

/** True if version (like process.versions.node) is at least min, comparing major.minor.patch. */
export function nodeAtLeast(min, version = process.versions.node) {
  const parse = (v) => v.split(".").map((part) => Number.parseInt(part, 10) || 0);
  const [a, b] = [parse(version), parse(min)];
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return true;
}
export const MARKETPLACE = "honeybadger";
// Copilot's plugin server wins over a user server with the same name, so EU accounts get one under this name.
export const COPILOT_EU_SERVER = "honeybadger-eu";
export const PLUGIN = `honeybadger@${MARKETPLACE}`;

/**
 * What the wizard asks the agent. Plain English instead of a slash command, so it works the same in every agent.
 * It names the region and its MCP server because an agent can have both a US and an EU server configured.
 */
export function prompt(region) {
  const host = new URL(MCP_URLS[region]).host;
  return (
    "Use the honeybadger-get-started skill to set up Honeybadger in this project. " +
    `My Honeybadger account is in the ${region.toUpperCase()} region, so use the Honeybadger MCP server at ${host}.`
  );
}

/**
 * Agents the wizard can set up.
 *
 *   bins     - CLI names to look for on PATH, in order
 *   skills   - the skills CLI's name for the agent
 *   mcp      - add-mcp's agent id, if add-mcp can register the MCP server
 *   launch   - (prompt, dir) => args that start the agent interactively with a
 *              prompt in dir; null if the wizard can't start it
 *   login    - the steps to log in to the MCP server in the agent, if it doesn't ask
 *   hint     - shown next to the agent in the picker
 *   listName - the name used mid-sentence, if different
 *   plugin   - true if the agent has a Honeybadger plugin the wizard can install
 *   projectSkills, projectMcp - the skills CLI's and add-mcp's names in project
 *              scope, if different (Claude Code has no global ones)
 *
 * Every agent but Claude Code reads skills from ~/.agents/skills.
 */
export const AGENTS = [
  {
    id: "claude",
    name: "Claude Code",
    projectSkills: "claude-code",
    projectMcp: "claude-code",
    bins: ["claude"],
    launch: (prompt) => [prompt],
  },
  {
    id: "codex",
    plugin: true,
    skills: "codex",
    name: "Codex",
    bins: ["codex"],
    mcp: "codex",
    launch: (prompt) => [prompt],
  },
  {
    id: "cursor",
    skills: "cursor",
    name: "Cursor",
    // The CLI was renamed from cursor-agent to agent.
    bins: ["agent", "cursor-agent"],
    mcp: "cursor",
    launch: (prompt) => [prompt],
  },
  {
    id: "opencode",
    skills: "opencode",
    name: "OpenCode",
    bins: ["opencode"],
    mcp: "opencode",
    launch: (prompt) => ["--prompt", prompt],
  },
  {
    id: "gemini",
    skills: "gemini-cli",
    name: "Gemini CLI",
    bins: ["gemini"],
    mcp: "gemini-cli",
    launch: (prompt) => ["-i", prompt],
  },
  {
    // Reads ~/.agents/skills since 1.5.16. The wizard writes its MCP config itself; see addMcpServer.
    id: "antigravity",
    skills: "antigravity-cli",
    name: "Antigravity CLI",
    bins: ["agy"],
    mcp: "antigravity",
    // Without --add-dir the session can start with no active workspace, even in a trusted folder.
    launch: (prompt, dir) => ["--add-dir", dir, "-i", prompt],
    // agy has no login command and doesn't start the MCP server's sign-in itself.
    login: "type /mcp, select honeybadger and choose Authenticate",
  },
  {
    id: "copilot",
    plugin: true,
    skills: "github-copilot",
    name: "GitHub Copilot CLI",
    bins: ["copilot"],
    mcp: "github-copilot-cli",
    launch: (prompt) => ["-i", prompt],
  },
  {
    id: "amp",
    skills: "amp",
    name: "Amp",
    bins: ["amp"],
    launch: null,
  },
  {
    id: "pi",
    plugin: true,
    skills: "pi",
    name: "Pi",
    bins: ["pi"],
    mcp: "pi",
    launch: (prompt) => [prompt],
  },
  {
    // Any agent that reads ~/.agents/skills. The wizard can't know where its MCP config lives, so it prints the
    // config to add.
    id: "other",
    skills: "universal",
    name: "Other agent",
    listName: "your other agent",
    bins: [],
    launch: null,
    hint: "copies the skills to ~/.agents/skills and shows the MCP config to add",
  },
];

export function findAgent(id) {
  return AGENTS.find((agent) => agent.id === id);
}

/**
 * True if this run installs the skills into ~/.agents/skills. Codex, Copilot and
 * Pi read that folder too, so they use it instead of their plugins when another
 * picked agent needs it (or has no CLI to install a plugin with), or when
 * Honeybadger skills are already there.
 */
export function usesSharedFolder(agents, { sharedSkills = [] } = {}) {
  const shared = agents.filter((agent) => agent.skills);
  if (shared.length === 0) return false;
  return sharedSkills.length > 0 || shared.some((agent) => !(agent.plugin && agent.bin));
}

/**
 * The steps that install Honeybadger for the chosen agents. A step is one of:
 *   { title, cmd: [bin, ...args], env?, ignoreFailure?, optional?, group? } - run a command
 *   { title, mcp: [agent ids], name, url }      - add or replace an MCP server with add-mcp
 *   { title, mcp: [agent ids], name, remove, command? } - remove an MCP server with add-mcp;
 *                                                command does the same, for the user to run
 *   { title, manual: [[bin, ...args], ...] }    - commands for the user to run
 *   { title, snippet, url }                     - MCP server details for the user to add
 *   { info }                                    - a note shown before the summary
 *
 * If an optional step fails, the wizard warns and skips the later steps in its group.
 *
 * Claude Code gets its plugin, which bundles the MCP server; the plugin's
 * mcp_url option picks the region's server. Codex, Copilot and Pi get their
 * plugins too, unless the run uses ~/.agents/skills (see usesSharedFolder).
 * Then the skills CLI installs the skills there for every agent, and the wizard
 * removes those agents' Honeybadger plugins so the skills don't load twice. An
 * agent that isn't picked but has the plugin is switched too, keeping its region.
 *
 * An agent without its CLI on PATH (agent.bin unset) still gets the skills and,
 * where add-mcp can write it, the MCP config. Claude Code and Amp need their
 * CLI, so they get the commands to run instead.
 *
 * state is what the wizard found before planning:
 *   marketplaces   - marketplace names per CLI ({ claude, codex, copilot });
 *                    an existing honeybadger marketplace is reused, since adding
 *                    ours would fail (Claude Code, Copilot) or replace it (Codex)
 *   sharedSkills   - honeybadger-* folders in ~/.agents/skills
 *   plugins        - per plugin agent with its CLI on PATH: { installed: true,
 *                    false, or null if unknown, sources (Pi's package sources) }
 *   servers        - MCP server names in each add-mcp agent's config
 *   copilotDisabled - true if Copilot has turned off servers named honeybadger,
 *                    null if unknown
 *   codexComments  - true if Codex's config.toml has comments, which add-mcp
 *                    would drop
 *
 * With scope "project", see projectSteps.
 */
export function plan(agents, region, { scope = "global", root, cwd = root, state = {}, env = process.env } = {}) {
  if (scope === "project") return projectSteps(agents, region, { root, cwd, state, env });
  const { marketplaces = {}, plugins = {}, servers = {}, copilotDisabled = false, codexComments = false } = state;
  const byId = Object.fromEntries(agents.map((agent) => [agent.id, agent]));
  const url = MCP_URLS[region];
  const server = region === "eu" ? "the EU MCP server" : "the MCP server";
  const install = ["claude", "plugin", "install", PLUGIN, "--config", `mcp_url=${url}`];
  const steps = [];
  const shared = usesSharedFolder(agents, state);

  if (byId.claude && !byId.claude.bin) {
    steps.push({
      title: "Install the Honeybadger plugin in Claude Code",
      manual: [
        ["claude", "plugin", "marketplace", "add", repoSource(env)],
        install,
      ],
    });
  } else if (byId.claude) {
    if (!marketplaces.claude?.includes(MARKETPLACE)) {
      steps.push({
        title: "Adding the Honeybadger marketplace to Claude Code",
        cmd: ["claude", "plugin", "marketplace", "add", repoSource(env)],
      });
    }
    // Also sets the region when the plugin is already installed.
    steps.push({ title: "Installing the Honeybadger plugin in Claude Code", cmd: install });
  }

  // Plugin agents that aren't picked but have the plugin, so they'd load the skills twice
  const added = shared
    ? AGENTS.filter((agent) => agent.plugin && !byId[agent.id] && plugins[agent.id]?.installed === true)
        .map((agent) => ({ ...agent, bin: agent.bins[0] }))
    : [];
  const switched = [...agents.filter((agent) => agent.plugin && agent.bin), ...added];

  if (shared) {
    const one = (agents, singular, plural) => (agents.length === 1 ? singular : plural);
    const noCli = agents.filter((agent) => agent.plugin && !agent.bin);
    const needs = agents.filter((agent) => agent.skills && !agent.plugin);
    const why = [];
    if (noCli.length > 0) {
      why.push(`${list(noCli)} ${one(noCli, "isn't", "aren't")} on the PATH, so the wizard can't install ` +
        `${one(noCli, "its plugin", "their plugins")}. ${one(noCli, "It uses", "They use")} ~/.agents/skills instead.`);
    }
    if (switched.length > 0) {
      const skip = `the wizard doesn't install ${one(switched, "its plugin", "their plugins")}, which would load`;
      if (noCli.length > 0) {
        why.push(`${list(switched)} ${one(switched, "reads", "read")} that folder too, so ${skip} the skills twice.`);
      } else if (needs.length > 0) {
        why.push(`${list(switched)} ${one(switched, "shares", "share")} ~/.agents/skills with ${list(needs)}, so ${skip} the skills twice.`);
      } else {
        why.push(`${list(switched)} ${one(switched, "reads", "read")} the Honeybadger skills already in ~/.agents/skills, so ${skip} them twice.`,
          `To use ${one(switched, "the plugin", "the plugins")}, delete the honeybadger-* folders there and run the wizard again.`);
      }
    }
    if (noCli.length > 0 || switched.length > 0) steps.push({ info: why.join("\n") });
  } else {
    steps.push(...pluginSteps(agents, region, marketplaces, env));
  }

  const skills = [...agents, ...added].filter((agent) => agent.skills);
  if (shared) {
    steps.push({
      title: `Installing the Honeybadger skills for ${list(skills)}`,
      cmd: ["npx", "-y", SKILLS_CLI, "add", repoSource(env), "--global",
        "--agent", ...skills.map((agent) => agent.skills), "--skill", "*", "--yes"],
      // Don't send the skills CLI's usage data on our users' behalf
      env: { DISABLE_TELEMETRY: "1" },
    });
  }

  // On the plugin path, Copilot's MCP server comes from its plugin, and so does Codex's for US. A Codex user
  // entry overrides its plugin's server, so one that's there is still replaced: it may be an earlier EU setup.
  const bundled = (agent) => !shared && agent.bin &&
    (agent.id === "copilot" || (agent.id === "codex" && region === "us" && !servers.codex?.includes("honeybadger")));
  const mcp = agents.filter((agent) => agent.mcp && !bundled(agent));
  const keeps = added.some((agent) => agent.id === "codex") && !servers.codex?.includes("honeybadger");
  if (codexComments && (keeps || mcp.some((agent) => agent.id === "codex"))) {
    // add-mcp parses config.toml and writes it back. `codex mcp add` would keep most comments, but it also
    // starts a browser login and waits for it, which the wizard can't show.
    steps.push({ info: "Codex's config.toml has comments. Adding the MCP server rewrites the file without them, so copy any comments to keep first." });
  }
  // The wizard writes Antigravity's config itself, so it gets its own step
  for (const group of splitAntigravity(mcp)) {
    steps.push({ title: `Adding ${server} to ${list(group)}`, mcp: group.map((agent) => agent.mcp), name: "honeybadger", url });
  }
  if (!shared && byId.copilot?.bin) {
    // The README's Copilot setup: the plugin's server for US, honeybadger-eu in its place for EU
    steps.push(...(region === "eu"
      ? [
          { title: `Adding the EU MCP server to GitHub Copilot CLI as ${COPILOT_EU_SERVER}`, mcp: ["github-copilot-cli"], name: COPILOT_EU_SERVER, url },
          { title: "Turning off the plugin's US MCP server in GitHub Copilot CLI", cmd: ["copilot", "mcp", "disable", "honeybadger"] },
        ]
      : copilotUsSteps(servers, copilotDisabled, "copilot")));
  }
  for (const agent of added) {
    // Keep the region the plugin setup used. Codex's plugin is US-only, but a
    // user entry overrides it. Pi's plugin has no MCP server.
    if (agent.id === "codex" && keeps) {
      steps.push({ title: "Keeping the plugin's MCP server in Codex", mcp: ["codex"], name: "honeybadger", url: MCP_URLS.us });
    } else if (agent.id === "copilot") {
      const kept = servers["github-copilot-cli"]?.includes(COPILOT_EU_SERVER) ? "eu" : "us";
      steps.push({
        title: `Keeping ${kept === "eu" ? "the EU MCP server" : "the MCP server"} in GitHub Copilot CLI`,
        mcp: ["github-copilot-cli"],
        name: "honeybadger",
        url: MCP_URLS[kept],
      });
    }
  }

  if (shared) {
    // Unpicked agents the wizard couldn't check get the commands to run themselves.
    const unchecked = AGENTS.filter((agent) => agent.plugin && !byId[agent.id] && plugins[agent.id]?.installed === null)
      .map((agent) => ({ ...agent, unpicked: true }));
    steps.push(...removalSteps([...switched, ...unchecked], plugins, servers, copilotDisabled));
    if (byId.copilot && !byId.copilot.bin && copilotDisabled === true) {
      // An earlier EU plugin setup turned off servers named honeybadger, and there's no CLI to turn ours on.
      steps.push({ title: "Turn the honeybadger MCP server back on in GitHub Copilot CLI", manual: [["copilot", "mcp", "enable", "honeybadger"]] });
    }
  }

  if (byId.other) {
    steps.push({
      title: `Add ${server} to your other agent`,
      // The common mcpServers format; agents with their own format (OpenCode's `mcp`, for one) need their docs
      snippet: JSON.stringify({ mcpServers: { honeybadger: { type: "http", url } } }, null, 2),
      url,
    });
  }

  if (byId.pi) {
    // As in the README's Pi setup
    steps.push({ title: "Log in to Honeybadger in Pi", manual: [["pi", "mcp", "login", "honeybadger"]], loginFor: "pi" });
  }

  if (byId.amp && !byId.amp.bin) {
    steps.push({
      title: `Add ${server} to Amp`,
      manual: [["amp", "mcp", "add", "honeybadger", url]],
    });
  } else if (byId.amp) {
    steps.push(
      {
        title: "Removing an existing honeybadger MCP server from Amp",
        cmd: ["amp", "mcp", "remove", "honeybadger"],
        ignoreFailure: true,
        // amp mcp remove takes the project's server before the global one, so it runs away from any project.
        cwd: tmpdir(),
      },
      {
        title: `Adding ${server} to Amp`,
        cmd: ["amp", "mcp", "add", "honeybadger", url],
      },
    );
  }

  return steps;
}

/**
 * Project scope: the skills and MCP config go in the repo at root, for every
 * agent. No plugins, and nothing outside root changes. Steps that write files
 * carry the paths they write, relative to root (add-mcp returns its own).
 *
 * It never changes global setup. Global setups that load the skills twice, or
 * instead of the project's, get a note naming the command that removes them.
 * Copilot, Pi, Gemini and OpenCode prefer the project's copy, so they get none.
 *
 * state:
 *   projectFiles - { githubMcp, mcpJson, ampServer }: whether root has .github/mcp.json and .mcp.json, and
 *                  whether its Amp settings have a honeybadger server
 *   sharedSkills - honeybadger-* folders in ~/.agents/skills
 *   plugins      - { codex, claude, copilot }: { installed: true, false, or null if unknown }
 *   copilotDisabled - true if Copilot turns off servers named honeybadger, null if unknown
 */
function projectSteps(agents, region, { root, cwd, state, env }) {
  const { projectFiles = {}, sharedSkills = [], plugins = {}, copilotDisabled = false } = state;
  const byId = Object.fromEntries(agents.map((agent) => [agent.id, agent]));
  const url = MCP_URLS[region];
  const server = region === "eu" ? "the EU MCP server" : "the MCP server";
  const steps = [];

  const global = sharedSkills.length > 0;
  // Cursor may load both copies too, but that's unverified, so it gets no note.
  if (byId.codex && global && plugins.codex?.installed) {
    steps.push({ info: "Codex also has the Honeybadger plugin and the skills in ~/.agents/skills, so it will see each skill more than once in this project. " +
      `To use only the project's, run: codex plugin remove ${PLUGIN}, then delete the honeybadger-* folders in ~/.agents/skills.` });
  } else if (byId.codex && global) {
    steps.push({ info: "Codex also loads the Honeybadger skills in ~/.agents/skills, so it will see each one twice in this project. " +
      "To use only the project's, delete the honeybadger-* folders there." });
  } else if (byId.codex && plugins.codex?.installed) {
    steps.push({ info: "Codex also has the Honeybadger plugin, so it will see each skill twice in this project. " +
      `To use only the project's, run: codex plugin remove ${PLUGIN}` });
  }
  if (byId.claude && plugins.claude?.installed) {
    steps.push({ info: "Claude Code also has the Honeybadger plugin, so it will see each skill twice in this project. " +
      `To use only the project's, run: claude plugin uninstall ${PLUGIN}` });
  }
  // Copilot prefers the project's skills, but its plugin's server, also named honeybadger, hides the project's.
  // An EU plugin setup also turned off servers named honeybadger in the user settings.
  if (byId.copilot && (plugins.copilot?.installed || copilotDisabled === true)) {
    const plugin = plugins.copilot?.installed;
    const off = copilotDisabled === true;
    const why = plugin && off
      ? "GitHub Copilot CLI also has the Honeybadger plugin and has turned off MCP servers named honeybadger, so it won't start the project's server."
      : plugin
        ? "GitHub Copilot CLI also has the Honeybadger plugin, whose MCP server is also named honeybadger, so Copilot uses it instead of the project's."
        : "GitHub Copilot CLI has turned off MCP servers named honeybadger in its user settings, so it won't start the project's.";
    const run = [...(plugin ? [`copilot plugin uninstall ${PLUGIN}`] : []), ...(off ? ["copilot mcp enable honeybadger"] : [])];
    steps.push({ info: `${why} To use the project's, run: ${run.join(" && ")}` });
  }
  if (byId.amp && global) {
    steps.push({ info: "Amp uses the Honeybadger skills in ~/.agents/skills over the project's. To use the project's, delete the honeybadger-* folders there." });
  }

  const skills = agents.filter((agent) => agent.projectSkills ?? agent.skills);
  if (skills.length > 0) {
    steps.push({
      title: `Installing the Honeybadger skills for ${list(skills)}`,
      cmd: ["npx", "-y", SKILLS_CLI, "add", repoSource(env),
        "--agent", ...skills.map((agent) => agent.projectSkills ?? agent.skills), "--skill", "*", "--yes"],
      env: { DISABLE_TELEMETRY: "1" },
      cwd: root,
      // With Claude Code alone, the skills CLI copies the skills into .claude/skills. With other agents too,
      // it links them there from .agents/skills.
      writes: [...(skills.some((agent) => agent.id !== "claude") ? [".agents/skills"] : []),
        ...(byId.claude ? [".claude/skills"] : []), "skills-lock.json"],
    });
  }

  // add-mcp won't create .mcp.json beside .github/mcp.json: Copilot would stop reading the latter.
  const shadowed = projectFiles.githubMcp && !projectFiles.mcpJson;
  const mcp = agents.filter((agent) => (agent.projectMcp ?? agent.mcp) && !(shadowed && agent.id === "claude"));
  for (const group of splitAntigravity(mcp)) {
    steps.push({
      title: `Adding ${server} to ${list(group)}`,
      mcp: group.map((agent) => agent.projectMcp ?? agent.mcp),
      name: "honeybadger",
      url,
      local: true,
      cwd: root,
    });
  }
  if (shadowed && byId.claude) {
    steps.push({
      title: `Add ${server} to Claude Code`,
      snippet: JSON.stringify({ mcpServers: { honeybadger: { type: "http", url } } }, null, 2),
      url,
      note: "Claude Code reads project MCP servers from .mcp.json, but this project has .github/mcp.json. " +
        "Once .mcp.json exists, Copilot stops reading .github/mcp.json. " +
        "Move the servers from .github/mcp.json into .mcp.json, then add this one:",
    });
  }

  if (byId.other) {
    steps.push({
      title: `Add ${server} to your other agent`,
      snippet: JSON.stringify({ mcpServers: { honeybadger: { type: "http", url } } }, null, 2),
      url,
    });
  }

  if (byId.pi) {
    steps.push({ title: "Log in to Honeybadger in Pi", manual: [["pi", "mcp", "login", "honeybadger"]], loginFor: "pi" });
  }

  // amp mcp add refuses an existing name. amp mcp remove has no --workspace flag: it checks the project's
  // settings first, then falls back to the global ones, so it only runs when the project has the server.
  const amp = ["amp", "mcp", "add", "--workspace", "honeybadger", url];
  const ampRemove = ["amp", "mcp", "remove", "honeybadger"];
  if (byId.amp && !byId.amp.bin) {
    steps.push({ title: `Add ${server} to Amp`, manual: projectFiles.ampServer ? [ampRemove, amp] : [amp] });
  } else if (byId.amp) {
    if (projectFiles.ampServer) {
      steps.push({ title: "Removing the project's honeybadger MCP server from Amp", cmd: ampRemove, cwd: root, writes: [".amp/settings.json"] });
    }
    steps.push({ title: `Adding ${server} to Amp`, cmd: amp, cwd: root, writes: [".amp/settings.json"] });
  }

  // Run from a subdirectory, the commands for the user need the root: Amp's --workspace uses the current directory.
  if (cwd !== root) {
    for (const step of steps.filter((step) => step.manual)) step.manual = [["cd", root], ...step.manual];
  }
  return steps;
}

/** Installs the plugins for picked plugin agents with their CLI, as the README does. */
function pluginSteps(agents, region, marketplaces, env) {
  const steps = [];
  const byId = Object.fromEntries(agents.filter((agent) => agent.bin).map((agent) => [agent.id, agent]));
  for (const id of ["codex", "copilot"]) {
    if (!byId[id]) continue;
    const name = byId[id].name;
    const known = marketplaces[id] !== undefined;
    // Codex's marketplace add silently replaces one with the same name, so it only runs when the list shows none.
    if (known ? !marketplaces[id].includes(MARKETPLACE) : id === "copilot") {
      steps.push({
        title: `Adding the Honeybadger marketplace to ${name}`,
        cmd: [id, "plugin", "marketplace", "add", repoSource(env)],
        // Copilot's fails if the marketplace exists, which the wizard couldn't check; the install below needs it either way.
        ignoreFailure: !known,
      });
    }
    steps.push({
      title: `Installing the Honeybadger plugin in ${name}`,
      cmd: id === "codex" ? ["codex", "plugin", "add", PLUGIN] : ["copilot", "plugin", "install", PLUGIN],
    });
  }
  if (byId.pi) {
    steps.push({ title: "Installing the Honeybadger package in Pi", cmd: ["pi", "install", piSource(env)] });
  }
  return steps;
}

/**
 * Removes the plugins of agents that now load the skills from ~/.agents/skills,
 * last, so a failure leaves the skills loaded twice rather than not at all.
 */
function removalSteps(agents, plugins, servers, copilotDisabled) {
  const steps = [];
  for (const agent of agents) {
    const found = plugins[agent.id];
    const remove = {
      codex: [["codex", "plugin", "remove", PLUGIN]],
      copilot: [["copilot", "plugin", "uninstall", PLUGIN]],
      pi: (found?.sources?.length ? found.sources : [piSource({})]).map((source) => ["pi", "remove", source]),
    }[agent.id];
    if (found?.installed === null) {
      steps.push({
        title: `The wizard couldn't check ${agent.name} for the Honeybadger plugin. If it has it, remove it`,
        manual: agent.id === "codex" && agent.unpicked && !servers.codex?.includes("honeybadger")
          // Its plugin may be its only server, which was US
          ? [["codex", "mcp", "add", "honeybadger", "--url", MCP_URLS.us], ...remove]
          : agent.id !== "copilot" ? remove : agent.unpicked
          // The wizard wrote no server for it, so keep the one its plugin setup used: honeybadger-eu, or the plugin's US one.
          ? (servers["github-copilot-cli"]?.includes(COPILOT_EU_SERVER)
              ? remove
              : [["copilot", "mcp", "add", "--transport", "http", "honeybadger", MCP_URLS.us], ...remove])
          : [...remove, ["copilot", "mcp", "enable", "honeybadger"], ["copilot", "mcp", "remove", COPILOT_EU_SERVER]],
      });
    } else if (found?.installed) {
      for (const cmd of remove) {
        steps.push({ title: `Removing the Honeybadger plugin from ${agent.name}`, cmd, optional: true, group: agent.id });
      }
    }
  }

  // Copilot's EU plugin setup turned off servers named honeybadger, which now includes ours.
  if (agents.some((agent) => agent.id === "copilot") && plugins.copilot?.installed !== null) {
    steps.push(...copilotUsSteps(servers, copilotDisabled, "copilot"));
  }
  return steps;
}

/** Undoes Copilot's EU plugin setup: turns servers named honeybadger back on and removes honeybadger-eu. */
function copilotUsSteps(servers, copilotDisabled, group) {
  const steps = [];
  if (copilotDisabled !== false) {
    steps.push({ title: "Turning on the honeybadger MCP server in GitHub Copilot CLI", cmd: ["copilot", "mcp", "enable", "honeybadger"], optional: true, group });
  }
  if (servers["github-copilot-cli"]?.includes(COPILOT_EU_SERVER)) {
    steps.push({ title: `Removing ${COPILOT_EU_SERVER} from GitHub Copilot CLI`, mcp: ["github-copilot-cli"], name: COPILOT_EU_SERVER, remove: true,
      optional: true, group, command: ["copilot", "mcp", "remove", COPILOT_EU_SERVER] });
  }
  return steps;
}

/** agents as add-mcp's group and Antigravity CLI, whose config the wizard writes itself, leaving out empty ones. */
function splitAntigravity(agents) {
  return [agents.filter((agent) => agent.id !== "antigravity"), agents.filter((agent) => agent.id === "antigravity")]
    .filter((group) => group.length > 0);
}

function list(agents) {
  return new Intl.ListFormat("en").format(agents.map((agent) => agent.listName ?? agent.name));
}
