/**
 * scheduler.js - should_check_in(), slot eligibility, date reset for CiC Check-in Agent
 */

const configState = require('./configState');

/**
 * Parse "HH:mm" into minutes since midnight
 */
function parseTimeToMinutes(timeStr) {
  const [h, m] = timeStr.split(':').map(Number);
  return h * 60 + m;
}

/**
 * Get current time as minutes since midnight (local time)
 */
function nowMinutes() {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
}

/**
 * Check if we're within the eligibility window of a target time
 * window: ±windowMinutes around the target
 */
function isWithinWindow(nowMin, targetTimeStr, windowMinutes) {
  const targetMin = parseTimeToMinutes(targetTimeStr);
  const diff = Math.abs(nowMin - targetMin);
  return diff <= windowMinutes;
}

/**
 * Reset state for today (new date)
 */
function resetStateForToday(state) {
  const today = new Date().toISOString().slice(0, 10);
  const checkinTimes = configState.loadConfig()?.checkin_times || configState.DEFAULT_CHECKIN_TIMES;
  const checkins_sent = {};
  checkinTimes.forEach((t) => {
    checkins_sent[t] = false;
  });
  return {
    ...state,
    date: today,
    checkins_sent,
  };
}

/**
 * Should we check in right now?
 * Returns slot_key (e.g. "16:45") if eligible, null otherwise.
 *
 * Rules:
 * - If state.date != today → reset slots for today
 * - For each target time: if within window AND not already sent → eligible
 */
function shouldCheckIn(now, state, config) {
  const today = new Date().toISOString().slice(0, 10);
  let currentState = { ...state };

  if (currentState.date !== today) {
    currentState = resetStateForToday(currentState);
    configState.saveState(currentState);
  }

  const checkinTimes = config.checkin_times || configState.DEFAULT_CHECKIN_TIMES;
  const windowMinutes = config.window_minutes ?? 2;
  const nowMin = now ?? nowMinutes();

  for (const slot of checkinTimes) {
    const alreadySent = currentState.checkins_sent?.[slot] === true;
    if (alreadySent) continue;

    if (isWithinWindow(nowMin, slot, windowMinutes)) {
      return slot;
    }
  }

  return null;
}

/**
 * Get the next scheduled check-in time (for status display)
 */
function getNextCheckInTime(config, state) {
  const today = new Date().toISOString().slice(0, 10);
  if (state?.date !== today) {
    return config.checkin_times?.[0] || '16:45';
  }

  const nowMin = nowMinutes();
  const checkinTimes = config.checkin_times || configState.DEFAULT_CHECKIN_TIMES;

  for (const slot of checkinTimes) {
    const targetMin = parseTimeToMinutes(slot);
    if (targetMin > nowMin && state.checkins_sent?.[slot] !== true) {
      return slot;
    }
  }

  return null; // All done for today
}

module.exports = {
  shouldCheckIn,
  getNextCheckInTime,
  parseTimeToMinutes,
  nowMinutes,
  resetStateForToday,
};
