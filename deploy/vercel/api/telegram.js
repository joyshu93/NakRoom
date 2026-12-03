const { createHmac } = require("node:crypto");
const { callTelegram, getBotToken, isOperator, matchesSecret } = require("../lib/telegram");

function validUpdate(update, now) {
  const message = update?.message;
  if (message?.chat?.type !== "private" || !Number.isSafeInteger(message.chat.id) ||
      message.chat.id <= 0 || message.from?.id !== message.chat.id ||
      message.from.is_bot !== false || !Number.isSafeInteger(update.update_id) ||
      message.date < now - 10 * 60 || !Number.isSafeInteger(message.date)) return false;
  if (typeof message.text !== "string" || message.text.length > 1500) return false;
  return /^\/(interval|add|remove|status|help|invite|members|revoke)(?:@\w+)?(?:\s|$)/.test(message.text) ||
    /^\/start(?:@\w+)?(?: invite_[a-f0-9]{32})?$/.test(message.text);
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
  const owner = process.env.TELEGRAM_CHAT_ID?.trim();
  const update = request.body;
  if (!/^[1-9]\d{0,15}$/.test(owner ?? "") ||
      !validUpdate(update, Math.floor(Date.now() / 1000))) return response.status(200).end();
  const chatId = String(update.message.chat.id);
  const isOwner = chatId === owner;
  try {
    const endpoint = new URL("/command", process.env.NAKROOM_WORKER_URL);
    if (endpoint.protocol !== "https:") return response.status(503).end();
    const result = await fetch(endpoint, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(8000),
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
      body: JSON.stringify({ updateId: update.update_id, text: update.message.text, chatId, isOwner }),
    });
    if (!result.ok) return response.status(502).end();
    const { reply, inviteCode } = await result.json();
    if (!reply) return response.status(200).end();
    let text = reply;
    if (inviteCode && isOwner) {
      const { data } = await callTelegram(getBotToken(), "getMe", {});
      const bot = data?.result?.username;
      if (!data?.ok || !/^[A-Za-z0-9_]+$/.test(bot ?? "")) return response.status(502).end();
      text += "\nhttps://t.me/" + bot + "?start=" + encodeURIComponent(inviteCode);
    }
    return response.json({ method: "sendMessage", chat_id: chatId, text,
      link_preview_options: { is_disabled: true } });
  } catch {
    return response.status(502).end();
  }
};
