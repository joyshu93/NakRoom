import assert from "node:assert/strict";
import { createHmac, timingSafeEqual } from "node:crypto";
import { test } from "node:test";
import { handleWebhook } from "./telegram.mjs";

test("Telegram accepts only signed private commands and distinguishes the owner", async (t) => {
  if (!crypto.subtle.timingSafeEqual) {
    Object.defineProperty(crypto.subtle, "timingSafeEqual", { value: timingSafeEqual, configurable: true });
    t.after(() => { delete crypto.subtle.timingSafeEqual; });
  }
  const env = { NAKROOM_CHECK_KEY: "test-key", TELEGRAM_BOT_TOKEN: "123:fake", TELEGRAM_CHAT_ID: "100" };
  const secret = createHmac("sha256", env.NAKROOM_CHECK_KEY).update("nakroom-telegram-webhook").digest("hex");
  const forward = t.mock.fn(async (command) => {
    assert.equal(command.updateId, 77);
    assert.equal(command.text, "내 감시 날짜");
    assert.equal(command.isOwner, command.chatId === "100");
    return Response.json({ reply: command.isOwner ? "감시 간격 15분" : null, keyboard: [["내 감시 날짜"]] });
  });
  function invoke(signature, userId, chatType, date = Math.floor(Date.now() / 1000)) {
    return handleWebhook(new Request("https://worker.example/telegram", {
      method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": signature },
      body: JSON.stringify({ update_id: 77, message: {
        chat: { id: userId, type: chatType }, from: { id: userId, is_bot: false }, date, text: "내 감시 날짜",
      } }),
    }), env, forward);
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
