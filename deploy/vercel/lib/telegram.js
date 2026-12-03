const { timingSafeEqual } = require("node:crypto");

function matchesSecret(provided, expected) {
  if (!expected || typeof provided !== "string") return false;
  const actual = Buffer.from(provided);
  const secret = Buffer.from(expected);
  return actual.length === secret.length && timingSafeEqual(actual, secret);
}

function isOperator(request) {
  const secret = process.env.NAKROOM_CHECK_KEY;
  return Boolean(secret) && matchesSecret(request.headers.authorization, "Bearer " + secret);
}

function getBotToken() {
  return process.env.TELEGRAM_BOT_TOKEN?.trim().replace(/^bot(?=\d+:)/i, "");
}

async function callTelegram(token, method, body) {
  const response = await fetch("https://api.telegram.org/bot" + token + "/" + method, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(6000),
    headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  return { status: response.status, data: await response.json().catch(() => null) };
}

function replyKeyboard(keyboard) {
  if (!Array.isArray(keyboard) || !keyboard.length) return undefined;
  return { keyboard, resize_keyboard: true, is_persistent: true };
}

module.exports = { callTelegram, getBotToken, isOperator, matchesSecret, replyKeyboard };
