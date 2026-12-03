import assert from "node:assert/strict";
import { createHmac, timingSafeEqual } from "node:crypto";
import { test } from "node:test";
import { handleWebhook } from "./telegram.mjs";

function fixture(t) {
  if (!crypto.subtle.timingSafeEqual) {
    Object.defineProperty(crypto.subtle, "timingSafeEqual", { value: timingSafeEqual, configurable: true });
    t.after(() => { delete crypto.subtle.timingSafeEqual; });
  }
  const env = { NAKROOM_CHECK_KEY: "test-key", TELEGRAM_BOT_TOKEN: "123:fake", TELEGRAM_CHAT_ID: "100",
    NAKROOM_TELEGRAM_WEBHOOK: "https://worker.example/telegram" };
  const secret = createHmac("sha256", env.NAKROOM_CHECK_KEY).update("nakroom-telegram-webhook").digest("hex");
  const post = (update, forward, signature = secret) => handleWebhook(new Request("https://worker.example/telegram", {
    method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": signature },
    body: JSON.stringify(update),
  }), env, forward);
  return { post, secret };
}

test("Telegram accepts only signed private commands and distinguishes the owner", async (t) => {
  const { post, secret } = fixture(t);
  const forward = t.mock.fn(async (command) => {
    assert.equal(command.updateId, 77);
    assert.equal(command.text, "내 감시 날짜");
    assert.equal(command.isOwner, command.chatId === "100");
    return Response.json({ reply: command.isOwner ? "감시 간격 15분" : null, keyboard: [["내 감시 날짜"]] });
  });
  function invoke(signature, userId, chatType, date = Math.floor(Date.now() / 1000)) {
    return post({ update_id: 77, message: {
        chat: { id: userId, type: chatType }, from: { id: userId, is_bot: false }, date, text: "내 감시 날짜",
    } }, forward, signature);
  }

  assert.equal((await invoke("0".repeat(64), 100, "private")).status, 404);
  assert.equal(await (await invoke(secret, 100, "group")).text(), "");
  assert.equal(await (await invoke(secret, 100, "private", 0)).text(), "");
  assert.equal(forward.mock.callCount(), 0);
  assert.equal(await (await invoke(secret, 999, "private")).text(), "");
  assert.deepEqual(await (await invoke(secret, 100, "private")).json(), {
    method: "sendMessage", chat_id: "100", text: "감시 간격 15분",
    link_preview_options: { is_disabled: true },
    reply_markup: { keyboard: [["내 감시 날짜"]], resize_keyboard: true, is_persistent: true },
  });
  assert.equal(forward.mock.callCount(), 2);
});

test("the date-add message opens the calendar as a Telegram Mini App", async (t) => {
  const { post } = fixture(t);
  const response = await post({ update_id: 81, message: {
    chat: { id: 100, type: "private" }, from: { id: 100, is_bot: false },
    date: Math.floor(Date.now() / 1000), text: "날짜 추가",
  } }, async () => Response.json({ reply: "날짜 추가", openCalendar: true }));
  const body = await response.json();
  assert.equal(body.method, "sendMessage");
  assert.deepEqual(body.reply_markup.inline_keyboard, [[{ text: "달력 열기", web_app: {
    url: "https://worker.example/calendar",
  } }]]);
});

test("calendar buttons edit the private calendar message and acknowledge every accepted tap", async (t) => {
  const { post } = fixture(t);
  const calendar = [[{ text: "25", callback_data: "cal:abcdef012345:2026-12:25" }]];
  const reply = "2026-12-25(금) 추가 완료\n👁 내가 추가한 날짜 · 🔴25";
  const callback = { id: "button-tap", data: calendar[0][0].callback_data,
    from: { id: 200, is_bot: false }, message: { message_id: 50, date: 1, chat: { id: 200, type: "private" } } };
  const forward = t.mock.fn(async (command) => {
    assert.deepEqual(command, { updateId: 80, callbackData: callback.data, chatId: "200", isOwner: false });
    return Response.json({ reply, inlineKeyboard: calendar });
  });
  const api = t.mock.method(globalThis, "fetch", async (url, request) => {
    assert.match(url, /\/answerCallbackQuery$/);
    assert.deepEqual(JSON.parse(request.body), { callback_query_id: "button-tap" });
    return Response.json({ ok: true, result: true });
  });
  assert.equal(await (await post({ update_id: 80, callback_query: {
    ...callback, from: { id: 300, is_bot: false },
  } }, forward)).text(), "");
  assert.equal(forward.mock.callCount(), 0);
  assert.deepEqual(await (await post({ update_id: 80, callback_query: callback }, forward)).json(), {
    method: "editMessageText", chat_id: "200", message_id: 50,
    text: reply, reply_markup: { inline_keyboard: calendar },
  });
  assert.deepEqual(await (await post({ update_id: 80, callback_query: callback },
    async () => Response.json({ reply: null }))).json(), {
    method: "answerCallbackQuery", callback_query_id: "button-tap",
  });
  assert.equal(api.mock.callCount(), 1);
});
