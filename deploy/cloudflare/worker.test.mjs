import assert from "node:assert/strict";
import { createHmac, timingSafeEqual } from "node:crypto";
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
const { default: worker, NakRoomMonitor } = await import("./worker.mjs");

function memoryStorage(records = new Map()) {
  return {
    async get(key) {
      return Array.isArray(key)
        ? new Map(key.map(name => [name, structuredClone(records.get(name))]))
        : structuredClone(records.get(key));
    },
    async put(key, value) { records.set(key, structuredClone(value)); },
    async transaction(fn) { return fn(this); },
  };
}

test("one Worker scan routes alerts directly, retries failed sends and warns only the owner during an outage", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-04T10:00:00+09:00") });
  const today = isoDay.format(new Date());
  const storage = memoryStorage();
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
    assert.deepEqual(body.watchDates, [today]);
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
  const existing = await storage.get("community");
  existing.members[0].dates.push("2026-12-03", "2026-12-08");
  await storage.put("community", existing);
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

  t.mock.timers.tick(15 * 60 * 1000);
  room.count = 0;
  assert.deepEqual(await run(), { status: "calendar_read", availableEntries: 0, pendingMessages: 0 });
  assert.equal(scanCount, 3);
  assert.equal(delivered.length, 4);
  assert.equal((await storage.get("monitor")).lastSuccessfulCheck, new Date().toISOString());

  monitor.vercel = async () => ({ status: "vercel_limited", loginAttempted: false });
  assert.equal((await run()).status, "vercel_limited");
  await run();
  assert.equal(delivered.length, 5);
  assert.equal(delivered[4].chat_id, "100");
  assert.match(delivered[4].text, /Vercel 실행 제한/);
});

test("Mini App saves only the signed user's dates in the bot's existing storage", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-03T17:20:00+09:00") });
  if (!crypto.subtle.timingSafeEqual) {
    Object.defineProperty(crypto.subtle, "timingSafeEqual", { value: timingSafeEqual, configurable: true });
    t.after(() => { delete crypto.subtle.timingSafeEqual; });
  }
  const token = "100:fake";
  const storage = memoryStorage(new Map([
    ["settings", { interval: 15, dates: ["2026-12-31"] }],
    ["community", { members: [{ chatId: "101", number: 1, dates: [] }], nextNumber: 2 }],
  ]));
  const env = { TELEGRAM_BOT_TOKEN: token, TELEGRAM_CHAT_ID: "100", NAKROOM: {
    idFromName: name => name,
    get: () => ({ fetch: (url, options) => monitor.fetch(new Request(url, options)) }),
  } };
  const monitor = new NakRoomMonitor({ storage }, env);
  const now = Math.floor(Date.now() / 1000);
  function signed(userId, issuedAt = now) {
    const fields = new URLSearchParams({ user: JSON.stringify({ id: userId }), signature: "fixture", auth_date: issuedAt });
    fields.sort();
    const secret = createHmac("sha256", "WebAppData").update(token).digest();
    const hash = createHmac("sha256", secret).update([...fields].map(pair => pair.join("=")).join("\n")).digest("hex");
    fields.set("hash", hash);
    return fields;
  }
  const dates = (initData, date) => worker.fetch(new Request("https://worker.example/calendar/dates", {
    method: "POST", body: JSON.stringify({ initData: initData.toString(), date }),
  }), env);
  const forged = signed(100);
  forged.set("user", JSON.stringify({ id: 101 }));
  assert.equal((await dates(forged, "2026-12-25")).status, 401);
  assert.equal((await dates(signed(101, now - 3601))).status, 401);
  assert.equal((await dates(signed(102))).status, 403);
  assert.equal((await dates(signed(101), "2026-02-30")).status, 400);
  assert.deepEqual(await (await dates(signed(100))).json(), { today: "2026-12-03", dates: ["2026-12-31"] });
  const christmas = await (await dates(signed(101), "2026-12-25")).json();
  assert.deepEqual(christmas.dates, ["2026-12-25"]);
  assert.match(christmas.reply, /추가 완료/);
  assert.deepEqual((await storage.get("settings")).dates, ["2026-12-31"]);
  assert.deepEqual((await storage.get("community")).members[0].dates, ["2026-12-25"]);
  assert.equal((await (await dates(signed(101), "2026-12-25")).json()).reply, "이미 추가된 날짜");
});
