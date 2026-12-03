import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { isoDay } from "./settings.mjs";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "cloudflare:workers") {
      return {
        url: "data:text/javascript,export class DurableObject {constructor(ctx,env){this.ctx=ctx;this.env=env;}}",
        shortCircuit: true,
      };
    }
    return next(specifier, context);
  },
});
const { NakRoomMonitor } = await import("./worker.mjs");

test("one Worker scan routes alerts directly, retries failed sends and warns only the owner during an outage", async (t) => {
  const today = isoDay.format(new Date());
  const records = new Map();
  const storage = {
    async get(key) {
      return Array.isArray(key)
        ? new Map(key.map(name => [name, structuredClone(records.get(name))]))
        : structuredClone(records.get(key));
    },
    async put(key, value) { records.set(key, structuredClone(value)); },
    async transaction(fn) { return fn(this); },
  };
  const monitor = new NakRoomMonitor({ storage }, { TELEGRAM_BOT_TOKEN: "100:fake", TELEGRAM_CHAT_ID: "100" });
  const room = { date: today, room: "일반실", count: 2 };
  let scanCount = 0;
  let sendSucceeds = false;
  const delivered = [];
  t.mock.method(globalThis, "fetch", async (url, request) => {
    assert.match(url, /^https:\/\/api\.telegram\.org\/.*\/sendMessage$/);
    const message = JSON.parse(request.body);
    delivered.push(message);
    return message.chat_id === "100" || sendSucceeds
      ? Response.json({ ok: true, result: {} }) : new Response(null, { status: 500 });
  });
  monitor.vercel = async (body) => {
    assert.equal(body.action, "scan");
    scanCount++;
    return { status: "calendar_read", scanCpuMs: 5000,
      scan: { today, rooms: [room], closedDates: [], defaultDates: [] } };
  };
  let updateId = 0;
  const command = (chatId, isOwner, text) => monitor.fetch(new Request("https://internal/command", {
    method: "POST", body: JSON.stringify({ updateId: ++updateId, chatId, isOwner, text }),
  })).then(res => res.json());
  const run = () => monitor.fetch(new Request("https://internal/run", { method: "POST" })).then(res => res.json());

  const invite = await command("100", true, "/invite");
  await command("101", false, "/start " + invite.inviteCode);
  assert.equal((await command("102", false, "/start " + invite.inviteCode)).reply, null);
  await command("101", false, "/add " + today);
  await command("100", true, "/add " + today);
  assert.equal((await run()).pendingMessages, 1);
  assert.equal(scanCount, 1);
  assert.deepEqual(delivered.map(message => message.chat_id), ["100", "101"]);
  assert.equal((await storage.get("settings")).dates[0], today);
  sendSucceeds = true;
  assert.equal((await run()).pendingMessages, 0);
  assert.equal(scanCount, 2);
  assert.deepEqual(delivered.map(message => message.chat_id), ["100", "101", "101", "100"]);
  assert.match((await command("100", true, "/status")).reply, /최근 정상 조회.*\n내 최근 알림/);
  assert.equal((await storage.get("monitor")).scanCpuHistory[0].count, 2);

  monitor.vercel = async () => ({ status: "vercel_limited", loginAttempted: false });
  assert.equal((await run()).status, "vercel_limited");
  await run();
  assert.equal(delivered.length, 5);
  assert.equal(delivered[4].chat_id, "100");
  assert.match(delivered[4].text, /Vercel 실행 제한/);
});
