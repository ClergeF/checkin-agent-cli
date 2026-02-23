/**
 * githubClient.js - GitHub API client for CiC Check-in Agent
 */

const axios = require('axios');

const GITHUB_API = 'https://api.github.com';

function getHeaders() {
  const token = process.env.GITHUB_TOKEN;
  return {
    Authorization: token ? `Bearer ${token}` : undefined,
    Accept: 'application/vnd.github.v3+json',
  };
}

/**
 * List public repos for a GitHub user (uses handle)
 */
async function listUserRepos(githubHandle) {
  const headers = getHeaders();
  const response = await axios.get(`${GITHUB_API}/users/${githubHandle}/repos`, {
    headers,
    params: { per_page: 100, sort: 'updated' },
    timeout: 15000,
  });
  return response.data.map((r) => ({
    full_name: r.full_name,
    name: r.name,
    owner: r.owner?.login,
    repo: r.name,
  }));
}

/**
 * List repos the authenticated user can edit (owner or collaborator)
 * Requires GITHUB_TOKEN.
 */
async function listReposUserCanEdit(githubHandle) {
  const token = process.env.GITHUB_TOKEN;
  if (token) {
    const response = await axios.get(`${GITHUB_API}/user/repos`, {
      headers: getHeaders(),
      params: { affiliation: 'owner,collaborator', per_page: 100, sort: 'updated' },
      timeout: 15000,
    });
    return response.data.map((r) => ({
      full_name: r.full_name,
      name: r.name,
      owner: r.owner?.login,
      repo: r.name,
    }));
  }
  return listUserRepos(githubHandle);
}

/**
 * Get recent commits for a repo
 */
async function getRecentCommits(owner, repo, limit = 10) {
  const response = await axios.get(`${GITHUB_API}/repos/${owner}/${repo}/commits`, {
    headers: getHeaders(),
    params: { per_page: limit },
    timeout: 10000,
  });
  return response.data;
}

/**
 * Format commits for LLM context (full first line of commit message for detail)
 */
function formatCommitsForContext(commits) {
  if (!commits || commits.length === 0) return '';
  return commits
    .map((c) => {
      const msg = (c.commit?.message || '').split('\n')[0].trim().slice(0, 150);
      const sha = (c.sha || '').slice(0, 7);
      return `${sha} ${msg}`;
    })
    .join(' | ');
}

/**
 * Validate that a repo exists and user has access
 */
async function validateRepo(owner, repo) {
  try {
    const response = await axios.get(`${GITHUB_API}/repos/${owner}/${repo}`, {
      headers: getHeaders(),
      timeout: 5000,
    });
    return { ok: true, full_name: response.data.full_name };
  } catch (err) {
    if (err.response?.status === 404) {
      return { ok: false, error: 'Repo not found' };
    }
    if (err.response?.status === 401) {
      return { ok: false, error: 'Invalid or missing GITHUB_TOKEN' };
    }
    return { ok: false, error: err.message || 'Failed to validate repo' };
  }
}

/**
 * Scan all configured repos from config, return summary for LLM
 * Repos in config: [{full_name: "owner/repo"}] or [{owner, repo}]
 */
async function scanWork(config) {
  const repos = config?.repos || [];
  if (repos.length === 0) {
    return { summary: 'No repos configured', repos: [] };
  }

  const results = [];
  for (const r of repos) {
    const fullName = r.full_name || (r.owner && r.repo ? `${r.owner}/${r.repo}` : null);
    if (!fullName) {
      results.push({ name: JSON.stringify(r), error: 'Invalid repo format', commits: [] });
      continue;
    }
    const [owner, repo] = fullName.split('/');
    if (!owner || !repo) {
      results.push({ name: fullName, error: 'Invalid repo format', commits: [] });
      continue;
    }
    try {
      const commits = await getRecentCommits(owner, repo);
      const formatted = formatCommitsForContext(commits);
      results.push({
        name: fullName,
        commits: formatted,
        uncommitted: null,
      });
    } catch (err) {
      results.push({
        name: fullName,
        error: err.response?.status === 404 ? 'Repo not found' : err.message || 'Failed to fetch',
        commits: [],
        uncommitted: null,
      });
    }
  }

  const summary = formatScanSummary(results);
  return { summary, repos: results };
}

/**
 * Format scan results for LLM context (same shape as old repoScanner)
 */
function formatScanSummary(results) {
  const parts = [];
  for (const r of results) {
    if (r.error) {
      parts.push(`[${r.name}]: ${r.error}`);
      continue;
    }
    const lines = [];
    if (r.commits) {
      lines.push(`Recent: ${r.commits}`);
    }
    if (lines.length > 0) {
      parts.push(`[${r.name}]: ${lines.join('; ')}`);
    } else {
      parts.push(`[${r.name}]: No recent commits`);
    }
  }
  return parts.join('\n');
}

module.exports = {
  listUserRepos,
  listReposUserCanEdit,
  getRecentCommits,
  formatCommitsForContext,
  validateRepo,
  scanWork,
  formatScanSummary,
};
