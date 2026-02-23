/**
 * openrouterClient.js - OpenRouter chat completions for CiC Check-in Agent
 */

const axios = require('axios');

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';

const SYSTEM_PROMPT = `You generate professional Slack check-in messages for a developer.
Output ONE paragraph (4-6 sentences).

RULES:
- Must start with "Today I "
- Base your message ONLY on the context provided (task, notes, Git work/commits)
- DO NOT invent, assume, or add information not in the context (e.g. do not mention errors, bugs, or issues unless explicitly stated in the context)
- Use the actual commit messages and repo names from the Git work section to describe what was done
- Be specific: name repos, summarize what the commits describe (features, fixes, docs changes)
- If "Previous check-ins today" is provided, build on it; do not repeat what was already said
- No markdown, no bullet lists, no code blocks
- No extra commentary like "Here's your check-in:"`;

/**
 * Generate a check-in message from context
 * @param {string} context - Task, notes, and optional repo scan summary
 * @param {string} model - OpenRouter model string
 * @returns {Promise<string>} - The generated message
 */
async function generateCheckIn(context, model) {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    throw new Error('OPENROUTER_API_KEY is not set');
  }

  const userContent = context.trim()
    ? `Context for my check-in:\n${context}\n\nGenerate my Slack check-in message based ONLY on the context above. Use the commit descriptions and repo names to describe what I did. Do not invent or assume anything not in the context.`
    : 'I have no specific context. Generate a brief generic check-in starting with "Today I ".';

  const response = await axios.post(
    OPENROUTER_URL,
    {
      model: model || 'stepfun/step-3.5-flash:free',
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: userContent },
      ],
      temperature: 0.7,
    },
    {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'https://github.com/cic-checkin-agent',
      },
      timeout: 30000,
    }
  );

  const text = response.data?.choices?.[0]?.message?.content?.trim();
  if (!text) {
    throw new Error('No content in OpenRouter response');
  }

  return text;
}

/**
 * Interactive chat - send message and get response (for agent chat command)
 * @param {string} userMessage
 * @param {string} model
 * @param {Array<{role: string, content: string}>} conversationHistory - optional
 * @returns {Promise<string>}
 */
async function chat(userMessage, model, conversationHistory = []) {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    throw new Error('OPENROUTER_API_KEY is not set');
  }

  const messages = [
    { role: 'system', content: 'You are a helpful assistant. Respond concisely.' },
    ...conversationHistory,
    { role: 'user', content: userMessage },
  ];

  const response = await axios.post(
    OPENROUTER_URL,
    {
      model: model || 'openai/gpt-3.5-turbo',
      messages,
      temperature: 0.7,
    },
    {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      timeout: 60000,
    }
  );

  const text = response.data?.choices?.[0]?.message?.content?.trim();
  if (!text) {
    throw new Error('No content in OpenRouter response');
  }

  return text;
}

module.exports = {
  generateCheckIn,
  chat,
};
