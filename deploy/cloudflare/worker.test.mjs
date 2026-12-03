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

test("one Worker scan routes alerts to each eligible recipient and preserves delivery retries", async () => {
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
  const monitor = new NakRoomMonitor({ storage }, {});
  const room = { date: today, room: "일반실", count: 2 };
  let scanCount = 0;
  let sendSucceeds = false;
  const delivered = [];
  monitor.vercel = async (body) => {
    if (body.action === "scan") {
      scanCount++;
      return { status: "calendar_read", scan: { today, rooms: [room], closedDates: [], defaultDates: [] } };
    }
    delivered.push(body.recipient);
    return { status: body.recipient === undefined || sendSucceeds ? "sent" : "telegram_failed" };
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
  assert.deepEqual(delivered, [undefined, "101"]);
  assert.equal((await storage.get("settings")).dates[0], today);
  sendSucceeds = true;
  assert.equal((await run()).pendingMessages, 0);
  assert.equal(scanCount, 2);
  assert.deepEqual(delivered, [undefined, "101", "101", undefined]);
  assert.match((await command("100", true, "/status")).reply, /최근 정상 조회.*\n내 최근 알림/);
});
