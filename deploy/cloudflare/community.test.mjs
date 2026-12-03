import assert from "node:assert/strict";
import { test } from "node:test";
import { communityCommand, communityFor, recipients } from "./community.mjs";
import { shareScan } from "./availability.mjs";
import { settingsFor } from "./settings.mjs";

const now = Date.parse("2026-12-03T15:00:00+09:00");
const owner = { chatId: "101", isOwner: true };
const first = { chatId: "102", isOwner: false };
const second = { chatId: "103", isOwner: false };

function fixture() {
  const settings = settingsFor({ interval: 15, dates: ["2026-12-09"] }, now);
  const community = communityFor();
  const send = (actor, text, when = now) => communityCommand(settings, community, { ...actor, text }, when);
  const invite = () => send(owner, "/invite").inviteCode;
  return { settings, community, send, invite };
}

test("only the administrator issues invites; links expire and can be redeemed once", () => {
  const { community, invite, send } = fixture();
  assert.equal(send(first, "/invite"), null);
  const expired = invite();
  assert.equal(send(first, "/start " + expired, now + 86400000), null);
  const old = invite();
  const token = invite();
  assert.equal(send(first, "/start " + old), null);
  assert.match(send(first, "/start " + token).reply, /1번/);
  assert.equal(send(second, "/start " + token), null);
  assert.equal(community.members.length, 1);
});

test("date changes are private, the administrator owns the interval, and revoked IDs stop receiving", () => {
  const { community, settings, invite, send } = fixture();
  send(first, "/start " + invite());
  send(second, "/start " + invite());
  send(first, "/add 2026-12-07 2026-12-08");
  send(second, "/add 2026-12-08");
  send(first, "/remove 2026-12-08");
  assert.match(send(first, "/interval 30").reply, /관리자만/);
  assert.equal(settings.interval, 15);
  send(owner, "/interval 30");
  assert.equal(settings.interval, 30);
  assert.deepEqual(recipients(settings, community, ["2026-12-04"]).map(r => [...r.dates]), [
    ["2026-12-04", "2026-12-09"], ["2026-12-07"], ["2026-12-08"],
  ]);
  assert.doesNotMatch(send(first, "/status").reply, /2026-12-08|2026-12-09/);
  send(owner, "/revoke 1");
  assert.equal(send(first, "/status"), null);
  assert.match(send(first, "/start " + invite()).reply, /3번/);
});

test("a shared scan delivers existing rooms to a new watcher and keeps notifications separate", () => {
  const { settings, community, invite, send } = fixture();
  const existing = { date: "2026-12-04", room: "일반실", count: 2 };
  const state = { availability: [existing], outbox: [] };
  send(first, "/start " + invite());
  send(first, "/add 2026-12-04");
  send(second, "/start " + invite());
  send(second, "/add 2026-12-07");
  const watchers = recipients(settings, community, [existing.date]);
  const scan = { today: "2026-12-03", closedDates: [], rooms: [
    existing, { date: "2026-12-07", room: "특실", count: 1 },
  ] };
  shareScan(state, scan, watchers);
  assert.deepEqual(state.outbox.map(({ recipient, date }) => [recipient, date]), [
    ["member-1", "2026-12-04"], ["member-2", "2026-12-07"],
  ]);
  state.outbox = [];
  shareScan(state, scan, watchers);
  assert.deepEqual(state.outbox, []);
  shareScan(state, { ...scan, rooms: [scan.rooms[1]], closedDates: [existing.date] }, watchers);
  shareScan(state, scan, watchers);
  assert.deepEqual(state.outbox.map(x => x.recipient), ["owner", "member-1"]);
  assert.ok(state.outbox.every(x => x.text.includes("예약 가능으로 변경")));
});
