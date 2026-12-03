function telegramConfig(env) {
  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  const owner = env.TELEGRAM_CHAT_ID?.trim();
  if (!/^\d+:[A-Za-z0-9_-]+$/.test(token ?? "") || !/^[1-9]\d{0,15}$/.test(owner ?? "")) return null;
  return { token, owner };
}

async function webhookSecret(key) {
  if (!key) return null;
  const encoder = new TextEncoder();
  const signingKey = await crypto.subtle.importKey("raw", encoder.encode(key),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const bytes = await crypto.subtle.sign("HMAC", signingKey, encoder.encode("nakroom-telegram-webhook"));
  return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

function keyboardMarkup(keyboard) {
  if (!Array.isArray(keyboard) || !keyboard.length) return undefined;
  return { keyboard, resize_keyboard: true, is_persistent: true };
}

async function callTelegram(token, method, body) {
  const result = await fetch("https://api.telegram.org/bot" + token + "/" + method, {
    method: "POST", redirect: "manual", signal: AbortSignal.timeout(6000),
    headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  if (!result.ok) return null;
  const data = await result.json().catch(() => null);
  return data?.ok === true ? data.result : null;
}

function messageBody(chatId, text, keyboard) {
  return { chat_id: chatId, text, link_preview_options: { is_disabled: true }, reply_markup: keyboardMarkup(keyboard) };
}

export async function sendTelegram(env, recipient, text, keyboard) {
  const config = telegramConfig(env);
  if (!config) return false;
  try {
    return Boolean(await callTelegram(config.token, "sendMessage",
      messageBody(recipient ?? config.owner, text, keyboard)));
  } catch {
    return false;
  }
}

function privateInput(update) {
  const callback = update?.callback_query;
  const message = callback ? callback.message : update?.message;
  const sender = callback ? callback.from : message?.from;
  const chatId = message?.chat?.id;
  if (message?.chat?.type !== "private" || !Number.isSafeInteger(chatId) || chatId <= 0 ||
      sender?.id !== chatId || sender.is_bot !== false || !Number.isSafeInteger(update.update_id)) return null;
  if (callback) {
    if (!Number.isSafeInteger(message.message_id) || message.message_id <= 0 || !message.date ||
        typeof callback.id !== "string" || !callback.id.length || callback.id.length > 64 ||
        typeof callback.data !== "string" || !callback.data.startsWith("cal:") || callback.data.length > 64) return null;
    return { chatId: String(chatId), callbackData: callback.data, callbackId: callback.id, messageId: message.message_id };
  }
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(message.date) || message.date < now - 600 ||
      typeof message.text !== "string" || message.text.length > 1500 || !message.text.trim()) return null;
  return { chatId: String(chatId), text: message.text };
}

export async function handleWebhook(request, env, forward) {
  const provided = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
  if (!/^[a-f0-9]{64}$/.test(provided ?? "")) return new Response(null, { status: 404 });
  const secret = await webhookSecret(env.NAKROOM_CHECK_KEY);
  const encoder = new TextEncoder();
  if (!secret || !crypto.subtle.timingSafeEqual(encoder.encode(provided), encoder.encode(secret))) {
    return new Response(null, { status: 404 });
  }
  const config = telegramConfig(env);
  if (!config) return new Response(null, { status: 503 });
  const update = await request.json().catch(() => null);
  const input = privateInput(update);
  if (!input) return new Response(null, { status: 200 });
  try {
    const { chatId, callbackId, messageId, ...command } = input;
    const isOwner = chatId === config.owner;
    const result = await forward({ updateId: update.update_id, ...command, chatId, isOwner });
    if (!result.ok) return new Response(null, { status: 502 });
    const { reply, inviteCode, keyboard, inlineKeyboard } = await result.json();
    if (callbackId) {
      const answer = { callback_query_id: callbackId };
      if (!reply) return Response.json({ method: "answerCallbackQuery", ...answer });
      await callTelegram(config.token, "answerCallbackQuery", answer).catch(() => null);
      return Response.json({ method: "editMessageText", chat_id: chatId, message_id: messageId,
        text: reply, reply_markup: { inline_keyboard: inlineKeyboard ?? [] } });
    }
    if (!reply) return new Response(null, { status: 200 });
    let text = reply;
    if (inviteCode && isOwner) {
      const bot = await callTelegram(config.token, "getMe", {});
      if (!/^[A-Za-z0-9_]+$/.test(bot?.username ?? "")) return new Response(null, { status: 502 });
      text += "\nhttps://t.me/" + bot.username + "?start=" + encodeURIComponent(inviteCode);
    }
    const body = messageBody(chatId, text, keyboard);
    if (inlineKeyboard) body.reply_markup = { inline_keyboard: inlineKeyboard };
    return Response.json({ method: "sendMessage", ...body });
  } catch {
    return new Response(null, { status: 502 });
  }
}

export async function manageWebhook(request, env) {
  const config = telegramConfig(env);
  const target = env.NAKROOM_TELEGRAM_WEBHOOK;
  if (!config || !target) return Response.json({ status: "not_configured" }, { status: 503 });
  try {
    const previous = new URL("/api/telegram", env.NAKROOM_VERCEL_ENDPOINT).href;
    const current = await callTelegram(config.token, "getWebhookInfo", {});
    if (!current) return Response.json({ status: "telegram_unavailable" }, { status: 502 });
    if (request.method === "GET") {
      const status = current.url === target ? "connected" : current.url === previous ? "on_vercel" :
        current.url ? "other_webhook" : "not_connected";
      return Response.json({ status, pendingUpdates: current.pending_update_count,
        lastErrorAt: current.last_error_date ?? null, calendarButtons: current.allowed_updates?.includes("callback_query") ?? false });
    }
    if (current.url && current.url !== target && current.url !== previous) {
      return Response.json({ status: "other_webhook" }, { status: 409 });
    }
    const secret = await webhookSecret(env.NAKROOM_CHECK_KEY);
    const installed = await callTelegram(config.token, "setWebhook", {
      url: target, secret_token: secret, allowed_updates: ["message", "callback_query"],
    });
    return installed ? Response.json({ status: "connected" }) :
      Response.json({ status: "telegram_rejected_webhook" }, { status: 502 });
  } catch {
    return Response.json({ status: "telegram_unavailable" }, { status: 502 });
  }
}
