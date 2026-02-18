/**
 * slackClient.js - Slack chat.postMessage for CiC Check-in Agent
 */

const axios = require('axios');

const SLACK_URL = 'https://slack.com/api/chat.postMessage';

/**
 * Post a message to the Coding in Color Slack channel
 * @param {string} text - The message to post
 * @param {string} [channelId] - Optional channel ID (token may be channel-scoped)
 * @returns {Promise<{ok: boolean, error?: string}>}
 */
async function postMessage(text, channelId) {
  const token = process.env.SLACK_USER_TOKEN;

  if (!token) {
    throw new Error('SLACK_USER_TOKEN is not set');
  }

  const payload = { text };
  if (channelId) {
    payload.channel = channelId;
  }

  const response = await axios.post(
    SLACK_URL,
    payload,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      timeout: 10000,
    }
  );

  const data = response.data;

  if (!data.ok) {
    return { ok: false, error: data.error || 'Unknown Slack error' };
  }

  return { ok: true };
}

module.exports = {
  postMessage,
};
