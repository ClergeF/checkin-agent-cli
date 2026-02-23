#!/usr/bin/env node
/**
 * CiC Check-in Agent - posts to Coding in Color Slack channel
 */

// Load .env before any code reads process.env
const path = require('path');
require('dotenv').config();
const dataDirEnv = path.join(process.env.USERPROFILE || process.env.HOME || process.cwd(), '.cic_checkin_agent', '.env');
require('dotenv').config({ path: dataDirEnv, override: true });

const fs = require('fs');
const readline = require('readline');
const { Command } = require('commander');
const chalk = require('chalk');
const configState = require('./configState');
const scheduler = require('./scheduler');
const openrouterClient = require('./openrouterClient');
const slackClient = require('./slackClient');
const githubClient = require('./githubClient');

const program = new Command();

program.name('checkin_agent').description('CiC Check-in Agent - posts to Coding in Color Slack');

/**
 * Print help: all commands with short explanations
 */
function printHelp() {
  console.log(chalk.bold.cyan('\nCiC Check-in Agent — Commands\n'));
  console.log(chalk.gray('  Run: checkin_agent <command> [options]\n'));

  const groups = [
    {
      title: 'Setup',
      commands: [
        ['init', 'Create config and state; verify env vars', '--github <handle>'],
      ],
    },
    {
      title: 'Config',
      commands: [
        ['set', 'Update task, notes, model, scan, channel, github, or times', '--task, --notes, --model, --scan, --channel, --github, --times'],
        ['reset', "Reset today's check-in slots", '--full (also clear repo scan memory)'],
      ],
    },
    {
      title: 'Interaction',
      commands: [
        ['chat', 'Interactive LLM chat for testing (no Slack)'],
        ['status', 'Show state, next check-in, repos'],
        ['history', 'Show recent posted check-ins', '-n <limit>'],
      ],
    },
    {
      title: 'Repos',
      commands: [
        ['select-repos', 'Interactive: fetch GitHub repos and pick which to add'],
        ['add-repo <owner/repo>', 'Add a repo (e.g. ClergeF/my-project)'],
        ['remove-repo <name>', 'Remove a repo'],
        ['list-repos', 'List approved repos'],
        ['scan-work', 'Fetch recent commits from GitHub'],
      ],
    },
    {
      title: 'Check-in',
      commands: [
        ['test', 'Dry-run: generate message without posting'],
        ['test-loop', 'Test loop: cycle through all slots every 15s (no Slack)'],
        ['checkin', 'Force a check-in now'],
        ['auto', 'One-shot: post if eligible'],
        ['auto --loop', 'Run continuously; check every 60s'],
      ],
    },
  ];

  groups.forEach((g) => {
    console.log(chalk.bold(g.title));
    g.commands.forEach(([cmd, desc, opts]) => {
      console.log(chalk.cyan('  ' + cmd.padEnd(22)), chalk.gray(desc));
      if (opts) console.log(chalk.gray('      ' + opts));
    });
    console.log();
  });

  console.log(chalk.gray('  Examples:'));
  console.log(chalk.gray('    checkin_agent init'));
  console.log(chalk.gray('    checkin_agent set --task "Building API"'));
  console.log(chalk.gray('    checkin_agent auto --loop\n'));
}

/**
 * Welcome and guide: runs when no command is provided
 */
function showWelcomeAndGuide() {
  console.log(chalk.bold.cyan('\n  CiC Check-in Agent\n'));
  console.log(chalk.gray('  Posts AI-generated work check-ins to your Coding in Color Slack channel.\n'));

  const config = configState.loadConfig();
  const state = configState.loadState();

  if (!config || !state) {
    console.log(chalk.yellow('  You haven\'t set up the agent yet. Start with:\n'));
    console.log(chalk.cyan('    1. checkin_agent init'));
    console.log(chalk.gray('       Creates config and state; verifies env vars (OPENROUTER_API_KEY, SLACK_USER_TOKEN, GITHUB_TOKEN)\n'));
    console.log(chalk.cyan('    2. checkin_agent set --github YourHandle'));
    console.log(chalk.gray('       Set your GitHub username\n'));
    console.log(chalk.cyan('    3. checkin_agent select-repos'));
    console.log(chalk.gray('       Pick which repos to include in check-ins\n'));
    console.log(chalk.cyan('    4. checkin_agent auto --loop'));
    console.log(chalk.gray('       Start the live agent (posts at 4:45 PM, 7:30 PM, 10:00 PM)\n'));
  } else {
    const next = scheduler.getNextCheckInTime(config, state);
    const hasRepos = (config.repos || []).length > 0;
    const hasGithub = !!config.github_handle;

    console.log(chalk.green('  Agent is configured.\n'));

    if (!hasGithub) {
      console.log(chalk.yellow('  → Set GitHub handle: checkin_agent set --github YourHandle\n'));
    }
    if (!hasRepos && config.scan_work_enabled) {
      console.log(chalk.yellow('  → Add repos: checkin_agent select-repos\n'));
    }

    console.log(chalk.gray('  Next check-in:'), next ? chalk.cyan(next) : chalk.gray('All done for today'));
    console.log(chalk.gray('  Repos tracked:'), (config.repos || []).length);
    console.log();

    console.log(chalk.gray('  Quick actions:'));
    console.log(chalk.cyan('    checkin_agent status'), chalk.gray('— see full state'));
    console.log(chalk.cyan('    checkin_agent checkin'), chalk.gray('— force a post now'));
    console.log(chalk.cyan('    checkin_agent auto --loop'), chalk.gray('— run the live agent'));
    console.log();
  }

  console.log(chalk.gray('  Run checkin_agent help to see all commands.\n'));
}

// --- help ---
program
  .command('help')
  .description('Show all commands and options')
  .action(() => {
    printHelp();
  });

// --- init ---
program
  .command('init')
  .description('Initialize agent config and state')
  .option('-g, --github <handle>', 'Set GitHub handle during init')
  .action((opts) => {
    const result = configState.init();
    if (result.ok) {
      if (opts.github) {
        const config = configState.loadConfig();
        config.github_handle = opts.github;
        configState.saveConfig(config);
        console.log(chalk.green('Agent initialized. GitHub handle set to'), chalk.cyan(opts.github));
      } else {
        console.log(chalk.green('Agent initialized. Config and state created in'), chalk.cyan(configState.getDataDir()));
      }
      console.log(chalk.gray('Set GitHub handle with: checkin_agent set --github YourHandle'));
    } else {
      console.error(chalk.red(result.error));
      process.exit(1);
    }
  });

// --- set ---
program
  .command('set')
  .description('Update task, notes, model, or scan settings')
  .option('-t, --task <task>', 'Set current task')
  .option('-n, --notes <notes>', 'Set notes')
  .option('-m, --model <model>', 'Set OpenRouter model')
  .option('-s, --scan <enabled>', 'Enable/disable repo scan (true|false)')
  .option('-c, --channel <channel>', 'Slack channel ID (optional if token is channel-scoped)')
  .option('-g, --github <handle>', 'GitHub handle (e.g. ClergeF)')
  .option('-T, --times <times>', 'Set check-in times (comma-separated, e.g. "16:45,19:30,22:00" or "default" for production)')
  .action((opts) => {
    const config = configState.loadConfig();
    if (!config) {
      console.error(chalk.red('Agent not initialized. Run: checkin_agent init'));
      process.exit(1);
    }
    let changed = false;
    if (opts.task !== undefined) {
      configState.setConfigField('task', opts.task);
      changed = true;
    }
    if (opts.notes !== undefined) {
      configState.setConfigField('notes', opts.notes);
      changed = true;
    }
    if (opts.model !== undefined) {
      configState.setConfigField('model', opts.model);
      changed = true;
    }
    if (opts.scan !== undefined) {
      const val = opts.scan === 'true' || opts.scan === '1';
      configState.setConfigField('scan_work_enabled', val);
      changed = true;
    }
    if (opts.channel !== undefined) {
      configState.setConfigField('channel', opts.channel);
      changed = true;
    }
    if (opts.github !== undefined) {
      configState.setConfigField('github_handle', opts.github);
      changed = true;
    }
    if (opts.times !== undefined) {
      let times;
      if (opts.times.toLowerCase() === 'default') {
        times = [...configState.DEFAULT_CHECKIN_TIMES];
        console.log(chalk.gray('Restoring production schedule:'), times.join(', '));
      } else {
        times = opts.times.split(',').map((t) => t.trim()).filter(Boolean);
        if (times.length === 0) {
          console.error(chalk.red('Invalid times. Use comma-separated HH:mm (e.g. 16:45,19:30,22:00) or "default"'));
          process.exit(1);
        }
      }
      configState.setConfigField('checkin_times', times);
      changed = true;
    }
    if (changed) {
      console.log(chalk.green('Config updated.'));
    } else {
      console.log(chalk.yellow('No options provided. Use --task, --notes, --model, --scan, --channel, --github, or --times'));
    }
  });

// --- reset ---
program
  .command('reset')
  .description('Reset agent memory (today\'s slots; optionally repo scan memory)')
  .option('--full', 'Full reset including repo scan memory')
  .action((opts) => {
    const state = configState.loadState();
    if (!state) {
      console.error(chalk.red('Agent not initialized. Run: checkin_agent init'));
      process.exit(1);
    }
    const today = new Date().toISOString().slice(0, 10);
    const config = configState.loadConfig();
    const times = config?.checkin_times || configState.DEFAULT_CHECKIN_TIMES;
    const checkins_sent = {};
    times.forEach((t) => {
      checkins_sent[t] = false;
    });
    const newState = {
      ...state,
      date: today,
      checkins_sent,
      last_checkin_at: null,
    };
    if (opts.full) {
      newState.last_commit_seen_by_repo = {};
      newState.last_scan_at = null;
    }
    configState.saveState(newState);
    console.log(chalk.green('Agent memory reset.'));
  });

// --- chat ---
program
  .command('chat')
  .description('Interactive chat with LLM (no Slack)')
  .action(async () => {
    const config = configState.loadConfig();
    if (!config) {
      console.error(chalk.red('Agent not initialized. Run: checkin_agent init'));
      process.exit(1);
    }
    const envCheck = configState.verifyEnvVars();
    if (!envCheck.ok) {
      console.error(chalk.red('Missing env vars:', envCheck.missing.join(', ')));
      process.exit(1);
    }

    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const conversationHistory = [];

    const ask = () => {
      rl.question(chalk.cyan('You: '), async (userInput) => {
        if (!userInput.trim()) {
          ask();
          return;
        }
        if (userInput.trim().toLowerCase() === 'exit' || userInput.trim().toLowerCase() === 'quit') {
          console.log(chalk.gray('Bye.'));
          rl.close();
          return;
        }
        try {
          const response = await openrouterClient.chat(userInput.trim(), config.model, conversationHistory);
          conversationHistory.push({ role: 'user', content: userInput.trim() });
          conversationHistory.push({ role: 'assistant', content: response });
          console.log(chalk.green('Agent:'), response);
        } catch (err) {
          console.error(chalk.red('Error:'), err.message);
          configState.logError('chat', err);
        }
        ask();
      });
    };
    console.log(chalk.gray('Chat with the LLM. Type exit or quit to leave.\n'));
    ask();
  });

// --- status ---
program
  .command('status')
  .description('Show current state')
  .action(() => {
    const config = configState.loadConfig();
    const state = configState.loadState();
    if (!config || !state) {
      console.error(chalk.red('Agent not initialized. Run: checkin_agent init'));
      process.exit(1);
    }
    const today = new Date().toISOString().slice(0, 10);
    console.log(chalk.bold('Status'));
    console.log('  Date:', today);
    console.log('  Check-ins sent today:');
    const sent = Object.entries(state.checkins_sent || {}).filter(([, v]) => v);
    if (sent.length === 0) {
      console.log('    (none)');
    } else {
      sent.forEach(([slot]) => console.log('    -', slot));
    }
    const next = scheduler.getNextCheckInTime(config, state);
    console.log('  Next scheduled:', next || '(all done for today)');
  console.log('  Scan enabled:', config.scan_work_enabled);
  if (config.github_handle) {
    console.log('  GitHub handle:', config.github_handle);
  }
  console.log('  Repos tracked:', (config.repos || []).length);
    if (state.last_checkin_at) {
      console.log('  Last post:', state.last_checkin_at);
    }
  });

// --- history ---
program
  .command('history')
  .description('Show recent check-ins')
  .option('-n, --limit <n>', 'Number of entries', '20')
  .action((opts) => {
    const limit = parseInt(opts.limit, 10) || 20;
    const entries = configState.readHistory(limit);
    if (entries.length === 0) {
      console.log(chalk.gray('No history yet.'));
      return;
    }
    entries.forEach((e) => {
      const text = e.text || e.message || '';
      console.log(chalk.cyan(e.timestamp || e.sent_at || ''), '-', text.length > 80 ? text.slice(0, 80) + '...' : text);
    });
  });

// --- add-repo ---
program
  .command('add-repo <repo>')
  .description('Add a GitHub repo (owner/repo, e.g. ClergeF/my-project)')
  .action(async (repoSpec) => {
    const config = configState.loadConfig();
    if (!config) {
      console.error(chalk.red('Agent not initialized. Run: checkin_agent init'));
      process.exit(1);
    }
    const match = repoSpec.match(/^([\w.-]+)\/([\w.-]+)$/);
    if (!match) {
      console.error(chalk.red('Invalid format. Use owner/repo (e.g. ClergeF/my-project)'));
      process.exit(1);
    }
    const [, owner, repo] = match;
    const fullName = `${owner}/${repo}`;
    const existing = (config.repos || []).find((r) => (r.full_name || `${r.owner}/${r.repo}`) === fullName);
    if (existing) {
      console.log(chalk.yellow('Repo already added:', fullName));
      return;
    }
    const validation = await githubClient.validateRepo(owner, repo);
    if (!validation.ok) {
      console.error(chalk.red('Cannot add repo:', validation.error));
      process.exit(1);
    }
    config.repos = config.repos || [];
    config.repos.push({ full_name: fullName });
    configState.saveConfig(config);
    console.log(chalk.green('Added repo:'), fullName);
  });

// --- remove-repo ---
program
  .command('remove-repo <name>')
  .description('Remove a repo from approved list (by full_name or short name)')
  .action((name) => {
    const config = configState.loadConfig();
    if (!config) {
      console.error(chalk.red('Agent not initialized. Run: checkin_agent init'));
      process.exit(1);
    }
    const before = (config.repos || []).length;
    config.repos = (config.repos || []).filter((r) => {
      const fn = r.full_name || (r.owner && r.repo ? `${r.owner}/${r.repo}` : '');
      const shortName = fn.split('/').pop();
      const match = fn === name || shortName === name || (config.github_handle && fn === `${config.github_handle}/${name}`);
      return !match;
    });
    if (config.repos.length === before) {
      console.error(chalk.red('Repo not found:', name));
      process.exit(1);
    }
    configState.saveConfig(config);
    console.log(chalk.green('Removed repo:'), name);
  });

// --- list-repos ---
program
  .command('list-repos')
  .description('List approved GitHub repos')
  .action(() => {
    const config = configState.loadConfig();
    if (!config) {
      console.error(chalk.red('Agent not initialized. Run: checkin_agent init'));
      process.exit(1);
    }
    const repos = config.repos || [];
    if (repos.length === 0) {
      console.log(chalk.gray('No repos configured. Use: checkin_agent select-repos or add-repo owner/repo'));
      return;
    }
    repos.forEach((r) => {
      const fn = r.full_name || (r.owner && r.repo ? `${r.owner}/${r.repo}` : JSON.stringify(r));
      console.log(' ', chalk.cyan(fn));
    });
  });

// --- select-repos ---
program
  .command('select-repos')
  .description('Interactive: fetch repos from GitHub and pick which to add')
  .action(async () => {
    const config = configState.loadConfig();
    if (!config) {
      console.error(chalk.red('Agent not initialized. Run: checkin_agent init'));
      process.exit(1);
    }
    if (!process.env.GITHUB_TOKEN) {
      console.error(chalk.red('GITHUB_TOKEN is required for select-repos'));
      process.exit(1);
    }
    const handle = config.github_handle;
    if (!handle) {
      console.error(chalk.red('GitHub handle not set. Run: checkin_agent set --github YourHandle'));
      process.exit(1);
    }
    try {
      const repos = await githubClient.listReposUserCanEdit(handle);
      if (repos.length === 0) {
        console.log(chalk.gray('No repos found.'));
        return;
      }
      console.log(chalk.bold('Repos you can edit:\n'));
      repos.forEach((r, i) => {
        console.log(`  ${i + 1}. ${r.full_name}`);
      });
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      rl.question(chalk.cyan('\nEnter repo numbers to add (space-separated, e.g. 1 3 5): '), (answer) => {
        rl.close();
        const nums = answer.trim().split(/\s+/).map((n) => parseInt(n, 10)).filter((n) => !isNaN(n) && n >= 1 && n <= repos.length);
        const selected = [...new Set(nums)].map((n) => repos[n - 1]);
        const existing = new Set((config.repos || []).map((r) => r.full_name || `${r.owner}/${r.repo}`));
        let added = 0;
        for (const r of selected) {
          if (!existing.has(r.full_name)) {
            config.repos = config.repos || [];
            config.repos.push({ full_name: r.full_name });
            existing.add(r.full_name);
            added++;
          }
        }
        configState.saveConfig(config);
        console.log(chalk.green(`Added ${added} repo(s).`));
      });
    } catch (err) {
      console.error(chalk.red('Error:', err.message));
      configState.logError('select-repos', err);
      process.exit(1);
    }
  });

// --- scan-work ---
program
  .command('scan-work')
  .description('Scan approved GitHub repos for recent commits')
  .action(async () => {
    const config = configState.loadConfig();
    if (!config) {
      console.error(chalk.red('Agent not initialized. Run: checkin_agent init'));
      process.exit(1);
    }
    try {
      const { summary } = await githubClient.scanWork(config);
      console.log(chalk.bold('Work Summary'));
      console.log(summary || chalk.gray('No changes detected.'));
    } catch (err) {
      console.error(chalk.red('Error:', err.message));
      configState.logError('scan-work', err);
      process.exit(1);
    }
  });

// --- checkin (forced) ---
async function runCheckInFlow(slotKey = null) {
  const config = configState.loadConfig();
  const state = configState.loadState();
  if (!config || !state) {
    throw new Error('Agent not initialized. Run: checkin_agent init');
  }
  const envCheck = configState.verifyEnvVars();
  if (!envCheck.ok) {
    throw new Error('Missing env vars: ' + envCheck.missing.join(', '));
  }

  let context = [];
  if (config.task) context.push(`Task: ${config.task}`);
  if (config.notes) context.push(`Notes: ${config.notes}`);

  if (config.scan_work_enabled && (config.repos || []).length > 0) {
    const { summary } = await githubClient.scanWork(config);
    if (summary) context.push(`Git work:\n${summary}`);
  }

  const previousCheckIns = configState.getTodaysCheckInsForContext();
  if (previousCheckIns) {
    context.push(`Previous check-ins today:\n${previousCheckIns}`);
  }

  const contextStr = context.join('\n\n') || 'No specific context.';

  if (!config.channel) {
    throw new Error('Slack channel not set. Run: checkin_agent set --channel C01234567');
  }

  const message = await openrouterClient.generateCheckIn(contextStr, config.model);
  const result = await slackClient.postMessage(message, config.channel);

  if (!result.ok) {
    configState.logError('Slack post failed', result.error);
    throw new Error('Slack post failed: ' + result.error);
  }

  const now = new Date().toISOString();
  const today = new Date().toISOString().slice(0, 10);

  let newState = { ...state, date: today, last_checkin_at: now };
  if (slotKey) {
    newState.checkins_sent = { ...(state.checkins_sent || {}), [slotKey]: true };
  } else {
    newState.checkins_sent = state.checkins_sent || {};
  }
  configState.saveState(newState);
  configState.appendHistory({ timestamp: now, slot: slotKey, text: message, sent_at: now });

  return message;
}

program
  .command('test')
  .description('Dry-run: generate check-in message without posting to Slack')
  .action(async () => {
    try {
      console.log(chalk.gray('[1/6] Loading config...'));
      const config = configState.loadConfig();
      const state = configState.loadState();
      if (!config || !state) {
        console.error(chalk.red('Agent not initialized. Run: checkin_agent init'));
        process.exit(1);
      }
      console.log(chalk.green('  OK Config loaded'));

      console.log(chalk.gray('[2/6] Verifying env vars...'));
      const envCheck = configState.verifyEnvVars();
      if (!envCheck.ok) {
        console.error(chalk.red('Missing env vars:', envCheck.missing.join(', ')));
        process.exit(1);
      }
      console.log(chalk.green('  OK All env vars present'));

      console.log(chalk.gray('[3/6] Gathering task/notes...'));
      let context = [];
      if (config.task) context.push(`Task: ${config.task}`);
      if (config.notes) context.push(`Notes: ${config.notes}`);
      console.log(chalk.green('  OK'), config.task ? `task: "${config.task}"` : 'no task', config.notes ? `notes set` : 'no notes');

      console.log(chalk.gray('[4/6] Scanning GitHub repos...'));
      if (config.scan_work_enabled && (config.repos || []).length > 0) {
        const { summary } = await githubClient.scanWork(config);
        if (summary) context.push(`Git work:\n${summary}`);
        console.log(chalk.green('  OK'), (config.repos || []).length, 'repo(s) scanned');
      } else {
        console.log(chalk.green('  OK'), 'scan disabled or no repos');
      }

      const previousCheckIns = configState.getTodaysCheckInsForContext();
      if (previousCheckIns) {
        context.push(`Previous check-ins today:\n${previousCheckIns}`);
        console.log(chalk.green('  OK'), 'previous check-ins included');
      }

      const contextStr = context.join('\n\n') || 'No specific context.';
      console.log(chalk.gray('[5/6] Building context for LLM...'));
      console.log(chalk.cyan('  Context:\n'), chalk.gray(contextStr));
      console.log(chalk.green('  OK Context ready'));

      console.log(chalk.gray('[6/6] Calling OpenRouter to generate message...'));
      const message = await openrouterClient.generateCheckIn(contextStr, config.model);
      console.log(chalk.green('  OK Message generated\n'));
      console.log(chalk.bold('Generated message (not posted to Slack):\n'), chalk.white(message));
    } catch (err) {
      console.error(chalk.red('Error:'), err.message);
      configState.logError('test', err);
      process.exit(1);
    }
  });

program
  .command('checkin')
  .description('Force check-in now')
  .action(async () => {
    try {
      const message = await runCheckInFlow();
      console.log(chalk.green('Check-in posted:'), message.slice(0, 80) + (message.length > 80 ? '...' : ''));
    } catch (err) {
      console.error(chalk.red('Error:'), err.message);
      configState.logError('checkin', err);
      process.exit(1);
    }
  });

// --- test-loop ---
const TEST_LOOP_INTERVAL_MS = 15 * 1000;

program
  .command('test-loop')
  .description('Test the loop with 15s interval; cycles through all 3 check-in times')
  .action(async () => {
    let tickCount = 0;
    console.log(chalk.cyan('Test loop: cycling through all 3 check-in times (16:45, 19:30, 22:00). Ctrl+C to stop.\n'));

    async function tick() {
      tickCount++;
      const checkinTimes = configState.DEFAULT_CHECKIN_TIMES;
      const slotIndex = (tickCount - 1) % checkinTimes.length;
      const slot = checkinTimes[slotIndex];

      console.log(chalk.bold(`--- Tick ${tickCount} (simulating ${slot}) ---`));

      try {
        console.log(chalk.gray('  [1] Loading config and state...'));
        const config = configState.loadConfig();
        const state = configState.loadState();
        if (!config || !state) {
          console.error(chalk.red('  Agent not initialized. Run: checkin_agent init'));
          setTimeout(tick, TEST_LOOP_INTERVAL_MS);
          return;
        }
        const times = config.checkin_times || configState.DEFAULT_CHECKIN_TIMES;
        const currentSlot = times[slotIndex % times.length];
        console.log(chalk.green('  OK Config loaded'));

        console.log(chalk.gray('  [2] Simulating slot'), chalk.cyan(currentSlot));
        console.log(chalk.green('  OK'), `Slot ${slotIndex + 1}/${times.length}:`, currentSlot);

        console.log(chalk.gray('  [3] Building context and generating message (dry-run, no Slack post)...'));

        let context = [];
        if (config.task) context.push(`Task: ${config.task}`);
        if (config.notes) context.push(`Notes: ${config.notes}`);
        if (config.scan_work_enabled && (config.repos || []).length > 0) {
          const { summary } = await githubClient.scanWork(config);
          if (summary) context.push(`Git work:\n${summary}`);
        }
        const previousCheckIns = configState.getTodaysCheckInsForContext();
        if (previousCheckIns) {
          context.push(`Previous check-ins today:\n${previousCheckIns}`);
        }
        const contextStr = context.join('\n\n') || 'No specific context.';

        const message = await openrouterClient.generateCheckIn(contextStr, config.model);
        console.log(chalk.green('  OK Would have posted:\n'), chalk.white(message));
      } catch (err) {
        console.error(chalk.red('  Error:'), err.message);
        configState.logError('test-loop', err);
      }

      console.log(chalk.gray(`\n  Next tick in 15 seconds...\n`));
      setTimeout(tick, TEST_LOOP_INTERVAL_MS);
    }

    await tick();
  });

// --- auto ---
program
  .command('auto')
  .description('Autonomous check-in (one-shot or loop)')
  .option('-l, --loop', 'Run continuously every 60s')
  .action(async (opts) => {
    async function tick() {
      try {
        const config = configState.loadConfig();
        const state = configState.loadState();
        if (!config || !state) {
          if (!opts.loop) {
            console.error(chalk.red('Agent not initialized. Run: checkin_agent init'));
            process.exit(1);
          }
          return;
        }

        const slot = scheduler.shouldCheckIn(null, state, config);
        if (slot) {
          console.log(chalk.cyan('Eligible at'), slot, '- posting...');
          await runCheckInFlow(slot);
          console.log(chalk.green('Posted.'));
        } else if (!opts.loop) {
          console.log(chalk.gray('Not eligible. Next check-in:', scheduler.getNextCheckInTime(config, state) || 'tomorrow'));
        }
      } catch (err) {
        console.error(chalk.red('Error:'), err.message);
        configState.logError('auto', err);
        if (!opts.loop) process.exit(1);
      }

      if (opts.loop) {
        setTimeout(tick, 60 * 1000); // 1 minute
      }
    }

    if (opts.loop) {
      console.log(chalk.cyan('Running in loop mode. Checking every 60s. Ctrl+C to stop.'));
    }
    await tick();
  });

// When no command provided: show welcome. When --help/-h: show full command list
const args = process.argv.slice(2);
if (args.length === 0) {
  showWelcomeAndGuide();
  process.exit(0);
}
if (args.length === 1 && (args[0] === '-h' || args[0] === '--help')) {
  printHelp();
  process.exit(0);
}

program.parse();
