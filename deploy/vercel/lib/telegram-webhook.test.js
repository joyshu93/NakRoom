const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const { test } = require("node:test");
const handler = require("../api/telegram");

test("forwards only signed private commands and identifies the administrator", async (t) => {
  const original = process.env;
  process.env = {
    ...original, NAKROOM_CHECK_KEY: "test-key", TELEGRAM_CHAT_ID: "123",
    NAKROOM_WORKER_URL: "https://worker.example",
  };
  t.after(() => { process.env = original; });
  const secret = createHmac("sha256", "test-key").update("nakroom-telegram-webhook").digest("hex");
  const forward = t.mock.method(globalThis, "fetch", async (url, request) => {
    assert.equal(url.href, "https://worker.example/command");
    const command = JSON.parse(request.body);
    assert.equal(command.updateId, 77);
    assert.equal(command.text, "내 감시 날짜");
    assert.equal(command.isOwner, command.chatId === "123");
    return Response.json({ reply: command.isOwner ? "감시 간격 15분" : null, keyboard: [["내 감시 날짜"]] });
  });
  async function invoke(signature, userId, chatType) {
    const response = {
      http: 200,
      setHeader() {},
      status(code) { this.http = code; return this; },
      json(body) { this.body = body; },
      end() {},
    };
    await handler({
      method: "POST", headers: { "x-telegram-bot-api-secret-token": signature },
      body: {
        update_id: 77,
        message: {
          chat: { id: userId, type: chatType }, from: { id: userId, is_bot: false },
          date: Math.floor(Date.now() / 1000), text: "내 감시 날짜",
        },
      },
    }, response);
    return response;
  }

  assert.equal((await invoke("wrong", 123, "private")).http, 404);
  assert.equal((await invoke(secret, 123, "group")).body, undefined);
  assert.equal(forward.mock.callCount(), 0);
  assert.equal((await invoke(secret, 999, "private")).body, undefined);
  assert.equal(forward.mock.callCount(), 1);
  assert.deepEqual((await invoke(secret, 123, "private")).body, {
    method: "sendMessage", chat_id: "123", text: "감시 간격 15분",
    link_preview_options: { is_disabled: true },
    reply_markup: { keyboard: [["내 감시 날짜"]], resize_keyboard: true, is_persistent: true },
  });
  assert.equal(forward.mock.callCount(), 2);
});
