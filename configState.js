/**
 * configState.js - Config/state read-write helpers for CiC Check-in Agent
 */

const fs = require('fs');
const path = require('path');

const DEFAULT_CHECKIN_TIMES = ['16:45', '19:30', '22:00'];
const REQUIRED_ENV_VARS = ['OPENROUTER_API_KEY', 'SLACK_USER_TOKEN', 'GITHUB_TOKEN'];

/**
 * Get the agent's data directory (Windows-friendly: %USERPROFILE%\.cic_checkin_agent\)
 */
function getDataDir() {
  const home = process.env.USERPROFILE || process.env.HOME || process.cwd();
  return path.join(home, '.cic_checkin_agent');
}

/**
 * Get paths to data files
 */
function getConfigPath() {
  return path.join(getDataDir(), 'config.json');
}

function getStatePath() {
  return path.join(getDataDir(), 'state.json');
}

function getHistoryPath() {
  return path.join(getDataDir(), 'history.jsonl');
}

function getErrorLogPath() {
  return path.join(getDataDir(), 'error.log');
}

/**
 * Create default config object
 */
function getDefaultConfig() {
  return {
    model: 'openai/gpt-3.5-turbo',
    checkin_times: [...DEFAULT_CHECKIN_TIMES],
    window_minutes: 2,
    scan_work_enabled: true,
    github_handle: '',
    repos: [],
    task: '',
    notes: '',
    channel: '',
  };
}

/**
 * Create default state for today
 */
function getDefaultState() {
  const today = new Date().toISOString().slice(0, 10);
  const checkins_sent = {};
  DEFAULT_CHECKIN_TIMES.forEach((t) => {
    checkins_sent[t] = false;
  });
  return {
    date: today,
    checkins_sent,
    last_checkin_at: null,
    last_scan_at: null,
    last_commit_seen_by_repo: {},
  };
}

/**
 * Ensure data directory exists
 */
function ensureDataDir() {
  const dir = getDataDir();
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

/**
 * Load config.json
 */
function loadConfig() {
  const configPath = getConfigPath();
  if (!fs.existsSync(configPath)) {
    return null;
  }
  const raw = fs.readFileSync(configPath, 'utf8');
  return JSON.parse(raw);
}

/**
 * Save config.json
 */
function saveConfig(config) {
  ensureDataDir();
  const configPath = getConfigPath();
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
}

/**
 * Load state.json
 */
function loadState() {
  const statePath = getStatePath();
  if (!fs.existsSync(statePath)) {
    return null;
  }
  const raw = fs.readFileSync(statePath, 'utf8');
  return JSON.parse(raw);
}

/**
 * Save state.json
 */
function saveState(state) {
  ensureDataDir();
  const statePath = getStatePath();
  fs.writeFileSync(statePath, JSON.stringify(state, null, 2), 'utf8');
}

/**
 * Verify required environment variables exist
 * Returns { ok: boolean, missing: string[] }
 */
function verifyEnvVars() {
  const missing = REQUIRED_ENV_VARS.filter((v) => !process.env[v] || process.env[v].trim() === '');
  return {
    ok: missing.length === 0,
    missing,
  };
}

/**
 * Initialize agent: create dir, default config, default state, verify env
 * Returns { ok: boolean, error?: string }
 */
function init() {
  const envCheck = verifyEnvVars();
  if (!envCheck.ok) {
    return { ok: false, error: `Missing env vars: ${envCheck.missing.join(', ')}` };
  }

  ensureDataDir();

  const configPath = getConfigPath();
  const statePath = getStatePath();

  if (!fs.existsSync(configPath)) {
    saveConfig(getDefaultConfig());
  }

  if (!fs.existsSync(statePath)) {
    saveState(getDefaultState());
  } else {
    // Ensure state has correct date and slots (reset if date changed)
    const state = loadState();
    const today = new Date().toISOString().slice(0, 10);
    if (state.date !== today) {
      const newState = getDefaultState();
      newState.last_commit_seen_by_repo = state.last_commit_seen_by_repo || {};
      saveState(newState);
    }
  }

  return { ok: true };
}

/**
 * Update a config field
 */
const ALLOWED_CONFIG_KEYS = ['model', 'checkin_times', 'window_minutes', 'scan_work_enabled', 'github_handle', 'repos', 'task', 'notes', 'channel'];

function setConfigField(key, value) {
  const config = loadConfig();
  if (!config) {
    throw new Error('Agent not initialized. Run: checkin_agent init');
  }
  if (!ALLOWED_CONFIG_KEYS.includes(key)) {
    throw new Error(`Unknown config field: ${key}`);
  }
  config[key] = value;
  saveConfig(config);
}

/**
 * Append to history.jsonl
 */
function appendHistory(entry) {
  ensureDataDir();
  const line = JSON.stringify(entry) + '\n';
  fs.appendFileSync(getHistoryPath(), line, 'utf8');
}

/**
 * Read recent history entries (last N lines)
 */
function readHistory(limit = 20) {
  const historyPath = getHistoryPath();
  if (!fs.existsSync(historyPath)) {
    return [];
  }
  const content = fs.readFileSync(historyPath, 'utf8');
  const lines = content.trim().split('\n').filter(Boolean);
  const entries = lines.slice(-limit).map((line) => {
    try {
      return JSON.parse(line);
    } catch {
      return null;
    }
  }).filter(Boolean);
  return entries.reverse();
}

/**
 * Get today's posted check-ins for LLM context (chronological order)
 * Returns a string like "[16:45]: Today I...\n[19:30]: Today I..."
 */
function getTodaysCheckInsForContext() {
  const entries = readHistory(10);
  const today = new Date().toISOString().slice(0, 10);
  const todays = entries.filter((e) => (e.timestamp || e.sent_at || '').slice(0, 10) === today);
  if (todays.length === 0) return '';
  return todays.map((e) => `[${e.slot || 'check-in'}]: ${e.text || ''}`).join('\n');
}

/**
 * Log error to error.log
 */
function logError(message, err) {
  ensureDataDir();
  const timestamp = new Date().toISOString();
  const line = `[${timestamp}] ${message}${err ? ' ' + String(err) : ''}\n`;
  fs.appendFileSync(getErrorLogPath(), line, 'utf8');
}

module.exports = {
  getDataDir,
  getConfigPath,
  getStatePath,
  getHistoryPath,
  getErrorLogPath,
  getDefaultConfig,
  getDefaultState,
  DEFAULT_CHECKIN_TIMES,
  ensureDataDir,
  loadConfig,
  saveConfig,
  loadState,
  saveState,
  verifyEnvVars,
  init,
  setConfigField,
  appendHistory,
  readHistory,
  getTodaysCheckInsForContext,
  logError,
};
