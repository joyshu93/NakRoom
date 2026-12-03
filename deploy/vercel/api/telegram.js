const { createHmac } = require("node:crypto");
const { callTelegram, getBotToken, isOperator, matchesSecret } = require("../lib/telegram");

function validUpdate(update, chatId, now) {
  const message = update?.message;
  if (!/^[1-9]\d*$/.test(chatId ?? "") || message?.chat?.type !== "private" ||
      String(message.chat.id) !== chatId || String(message.from?.id) !== chatId ||
      message.from.is_bot !== false || !Number.isSafeInteger(update.update_id) ||
      message.date < now - 10 * 60 || !Number.isSafeInteger(message.date)) return false;
  if (typeof message.text !== "string" || message.text.length > 1500) return false;
  return /^\/(interval|add|remove|status|help)(?:@\w+)?(?:\s|$)/.test(message.text) ||
    /^\/start(?:@\w+)?$/.test(message.text);
}

async function manageWebhook(request, response, secret) {
  if (!isOperator(request)) return response.status(404).end();
  const token = getBotToken();
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  if (!/^\d+:[A-Za-z0-9_-]+$/.test(token ?? "") || !/^[A-Za-z0-9.-]+$/.test(host ?? "") ||
      !process.env.NAKROOM_WORKER_URL) return response.status(503).json({ status: "not_configured" });
  const url = "https://" + host + "/api/telegram";
  try {
    const { data } = await callTelegram(token, "getWebhookInfo", {});
    if (!data?.ok) return response.status(502).json({ status: "telegram_unavailable" });
    if (request.method === "GET") {
      return response.json({
        status: data.result.url === url ? "connected" : data.result.url ? "existing_webhook" : "not_connected",
        pendingUpdates: data.result.pending_update_count,
      });
    }
    if (data.result.url && data.result.url !== url) {
      return response.status(409).json({ status: "existing_webhook" });
    }
    const result = await callTelegram(token, "setWebhook", { url, secret_token: secret, allowed_updates: ["message"] });
    return result.data?.ok ? response.json({ status: "connected" })
                           : response.status(502).json({ status: "telegram_rejected_webhook" });
  } catch {
    return response.status(502).json({ status: "telegram_unavailable" });
  }
}

module.exports = async function handler(request, response) {
  response.setHeader("Cache-Control", "no-store");
  const key = process.env.NAKROOM_CHECK_KEY;
  if (!key) return response.status(404).end();
  const secret = createHmac("sha256", key).update("nakroom-telegram-webhook").digest("hex");
  if (["GET", "PUT"].includes(request.method)) return manageWebhook(request, response, secret);
  if (request.method !== "POST" || !matchesSecret(request.headers["x-telegram-bot-api-secret-token"], secret)) {
    return response.status(404).end();
  }
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  const update = request.body;
  if (!validUpdate(update, chatId, Math.floor(Date.now() / 1000))) return response.status(200).end();
  try {
    const endpoint = new URL("/command", process.env.NAKROOM_WORKER_URL);
    if (endpoint.protocol !== "https:") return response.status(503).end();
    const result = await fetch(endpoint, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
      body: JSON.stringify({ updateId: update.update_id, text: update.message.text }),
    });
    if (!result.ok) return response.status(502).end();
    const { reply } = await result.json();
    if (!reply) return response.status(200).end();
    return response.json({ method: "sendMessage", chat_id: chatId, text: reply });
  } catch {
    return response.status(502).end();
  }
};
