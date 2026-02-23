# CiC Check-in Agent

A Node.js CLI agent that posts AI-generated work check-ins to the Coding in Color Slack channel. Runs on Windows (VS Code) and supports a live loop mode that checks every 60 seconds.

## Prerequisites

- Node.js 18+
- Credentials in `.env` file: `OPENROUTER_API_KEY`, `SLACK_USER_TOKEN`, `GITHUB_TOKEN`

## Setup (Windows PowerShell)

### 1. Install dependencies

```powershell
cd cic_checkin_agent
npm install
```

### 2. Initialize the agent

```powershell
node index.js init
node index.js init --github ClergeF
```

This creates `%USERPROFILE%\.cic_checkin_agent\` with config and state.

### 3. Set up credentials (via .env file)

Create a `.env` file in `%USERPROFILE%\.cic_checkin_agent\`:

```
OPENROUTER_API_KEY=your-openrouter-key
SLACK_USER_TOKEN=your-slack-user-oauth-token
GITHUB_TOKEN=your-github-personal-access-token
```

You can also put `.env` in the project directory; the agent loads from both. Data-directory `.env` takes precedence.

`SLACK_USER_TOKEN` posts as you; if it's channel-scoped, no channel ID is needed. Otherwise, set the channel via `checkin_agent set --channel C01234567` after init.

### 4. Set GitHub handle and add repos

```powershell
# Set GitHub handle (if not done during init)
node index.js set --github ClergeF

# Interactive: fetch your repos and pick which to add
node index.js select-repos

# Or add manually by owner/repo
node index.js add-repo ClergeF/my-project
```

### 5. Test one-shot auto

```powershell
node index.js auto
```

Checks if it's time to post. If not eligible, prints next scheduled time.

### 6. Start the loop (live agent)

```powershell
node index.js auto --loop
```

Runs continuously, checking every 60 seconds. Press Ctrl+C to stop.

## Commands

Run `checkin_agent` with no command to see a welcome and setup guide. Run `checkin_agent help` or `checkin_agent --help` to list all commands.

### Setup

| Command | Description |
|---------|-------------|
| `checkin_agent help` | Show all commands with short explanations |
| `checkin_agent init` | Create config and state; verify env vars |
| ↳ `--github <handle>` | Set GitHub handle during init |

### Config

| Command | Description |
|---------|-------------|
| `checkin_agent set` | Update config |
| ↳ `--task <task>` | Set current task |
| ↳ `--notes <notes>` | Set notes |
| ↳ `--model <model>` | OpenRouter model |
| ↳ `--scan <true/false>` | Enable/disable repo scan |
| ↳ `--channel <channel>` | Slack channel ID |
| ↳ `--github <handle>` | GitHub handle |
| ↳ `--times <times>` | Check-in times (e.g. `"16:45,19:30,22:00"` or `default`) |
| `checkin_agent reset` | Reset today's slots |
| ↳ `--full` | Also clear repo scan memory |

### Interaction / status

| Command | Description |
|---------|-------------|
| `checkin_agent chat` | Interactive LLM chat (no Slack) |
| `checkin_agent status` | Show state, next check-in, repos |
| `checkin_agent history` | Show recent posted check-ins |
| ↳ `-n <limit>` | Number of entries (default 20) |

### Repos

| Command | Description |
|---------|-------------|
| `checkin_agent select-repos` | Interactive: fetch GitHub repos and pick which to add |
| `checkin_agent add-repo <owner/repo>` | Add a repo (e.g. `ClergeF/my-project`) |
| `checkin_agent remove-repo <name>` | Remove a repo |
| `checkin_agent list-repos` | List approved repos |
| `checkin_agent scan-work` | Fetch recent commits from GitHub; print summary |

### Check-in actions

| Command | Description |
|---------|-------------|
| `checkin_agent test` | Dry-run: generate message without posting (no Slack) |
| `checkin_agent test-loop` | Test loop: cycle through all 3 slots every 15s (no Slack) |
| `checkin_agent checkin` | Force check-in now |
| `checkin_agent auto` | One-shot: post if eligible |
| `checkin_agent auto --loop` | Run continuously; check every 60s |

## Running as `checkin_agent` globally

```powershell
npm link
checkin_agent init
checkin_agent status
checkin_agent auto --loop
```

## Check-in schedule

Default times (local machine time):
- 4:45 PM (16:45)
- 7:30 PM (19:30)
- 10:00 PM (22:00)

Eligibility window: ±2 minutes. At most one post per slot per day.

To change times (e.g. for testing): `checkin_agent set --times "12:02,12:03,12:04"`.  
To restore the production schedule: `checkin_agent set --times default`.

## GitHub token

Create a Personal Access Token at GitHub Settings > Developer settings > Personal access tokens. Use classic or fine-grained; for private repos, enable `repo` scope (classic) or `contents: read` (fine-grained).

## Data directory

All files live in `%USERPROFILE%\.cic_checkin_agent\`:
- `.env` - Your credentials (OPENROUTER_API_KEY, SLACK_USER_TOKEN, GITHUB_TOKEN)
- `config.json` - Settings, schedule, repos
- `state.json` - Today's slots, last post time
- `history.jsonl` - Debug log of posted messages
- `error.log` - Errors
