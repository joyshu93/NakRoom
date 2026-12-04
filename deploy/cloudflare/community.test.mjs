import assert from "node:assert/strict";
import { test } from "node:test";
import { communityCommand, communityFor, recipients } from "./community.mjs";
import { formatReport, queueReports } from "./availability.mjs";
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
  send(first, "/add 2026-12-07 2026-12-10");
  send(second, "/add 2026-12-10");
  send(first, "/remove 2026-12-10");
  assert.match(send(first, "/interval 30").reply, /관리자만/);
  assert.equal(settings.interval, 15);
  send(owner, "/interval 30");
  assert.equal(settings.interval, 30);
  const defaults = ["2026-12-04", "2026-12-05", "2026-12-31"];
  assert.deepEqual(recipients(settings, community, defaults).map(r => [...r.dates]), [
    ["2026-12-04", "2026-12-05", "2026-12-31", "2026-12-09"],
    ["2026-12-04", "2026-12-05", "2026-12-07"],
    ["2026-12-04", "2026-12-05", "2026-12-10"],
  ]);
  assert.doesNotMatch(send(first, "/status").reply, /2026-12-10|2026-12-09/);
  send(owner, "/revoke 1");
  assert.equal(send(first, "/status"), null);
  assert.match(send(first, "/start " + invite()).reply, /3번/);
});

test("a shared scan reports Friday and Saturday to everyone and keeps extra dates private", () => {
  const { settings, community, invite, send } = fixture();
  const existing = { date: "2026-12-04", room: "일반실", count: 2 };
  const state = { outbox: [] };
  send(first, "/start " + invite());
  assert.match(send(owner, "/status").reply, /3.53시간/);
  assert.doesNotMatch(send(first, "/status").reply, /예상 CPU/);
  send(second, "/start " + invite());
  send(second, "/add 2026-12-07");
  const watchers = recipients(settings, community, [existing.date]);
  const scan = { defaultDates: [existing.date], rooms: [
    existing, { date: "2026-12-07", room: "특실", count: 1 },
  ] };
  for (const _ of [1, 2]) {
    queueReports(state, scan, watchers, ["2026-12-07", ...settings.dates]);
    assert.deepEqual(state.outbox.map((r, index) => [r.recipient, formatReport(r, watchers[index].dates)[0]]), [
      ["owner", "12/04(금)\n일반실 2개"], ["member-1", "12/04(금)\n일반실 2개"],
      ["member-2", "12/04(금)\n일반실 2개\n\n12/07(월)\n특실 1개"],
    ]);
  }
});

test("registered members can open the new calendar and still use an earlier calendar message", () => {
  const { settings, community, invite } = fixture();
  const click = (text, menu) => communityCommand(settings, community, { ...first, text }, now, null, menu);
  const press = ({ callback_data }, menu) => communityCommand(settings, community, {
    ...first, callbackData: callback_data,
  }, now, null, menu);
  const button = (view, label) => view.inlineKeyboard.flat().find(item => item.text === label);
  const joined = click("/start " + invite());
  assert.match(joined.reply, /등록 완료[\s\S]*NakRoom 사용법/);
  assert.ok(joined.keyboard.flat().includes("날짜 추가"));
  assert.ok(!joined.keyboard.flat().includes("감시 간격"));
  const launch = click("날짜 추가");
  assert.deepEqual(launch, { reply: "날짜 추가", openCalendar: true, menu: null });
  const calendar = click("이전 달", { mode: "add", month: "2026-12", id: "abcdef012345" });
  assert.deepEqual(calendar.inlineKeyboard[0].map(item => item.text), Array.from("일월화수목금토"));
  assert.deepEqual(calendar.inlineKeyboard[1].map(item => item.text), ["·", "·", "·", "·", "3", "4", "5"]);
  assert.match(calendar.reply, /🔴 주말·공휴일 · 5, 6, 12, 13, 19, 20, 25, 26, 27$/);
  const christmas = press(button(calendar, "25"), calendar.menu);
  const yearEnd = press(button(christmas, "31"), christmas.menu);
  assert.match(yearEnd.reply, /👁 내가 추가한 날짜 · 🔴25, 31$/);
  assert.match(click("이전 달", calendar.menu).reply, /👁 내가 추가한 날짜 · 🔴25, 31$/);
  const dateLabels = yearEnd.inlineKeyboard.slice(1, -2).flat().map(item => item.text).filter(label => label !== "·");
  assert.deepEqual(dateLabels, Array.from({ length: 29 }, (_, index) => index + 3)
    .filter(day => ![8, 15, 22, 29].includes(day)).map(String));
  assert.equal(press(calendar.inlineKeyboard[1][2], calendar.menu), null);
  assert.equal(press(button(calendar, "7"), launch.menu), null);
  const january = press(button(calendar, "다음 달 ›"), calendar.menu);
  assert.match(january.reply, /2027년 1월/);
  const february = press(button(january, "다음 달 ›"), january.menu);
  assert.match(february.reply, /🔴 주말·공휴일 · 6, 7, 8, 13, 14, 20, 21, 27, 28$/);
  assert.equal(press(button(calendar, "7"), january.menu), null);
  const december = press(button(january, "‹ 이전 달"), january.menu);
  const added = press(button(december, "7"), december.menu);
  assert.match(added.reply, /2026-12-07\(월\) 추가 완료/);
  assert.match(added.reply, /👁 내가 추가한 날짜 · 7, 🔴25, 31$/);
  const another = press(button(added, "13"), added.menu);
  assert.match(another.reply, /2026-12-13\(일\) 추가 완료/);
  assert.equal(press(button(another, "완료"), another.menu).menu, null);
  assert.match(click("내 감시 날짜").reply, /2026-12-07/);
  assert.deepEqual(settings.dates, ["2026-12-09"]);
  click("/add 2027-02-04 2026-12-10");
  const monitored = { pendingDates: ["2026-12-10", "2026-12-09"] };
  const status = communityCommand(settings, community, { ...first, text: "내 감시 날짜" }, now, monitored);
  assert.match(status.reply, /조회 대기 · 2026-12-10, 2027-02-04/);
  assert.doesNotMatch(status.reply, /2026-12-09/);
  const remove = click("날짜 삭제");
  assert.ok(remove.keyboard.flat().includes("2026-12-07(월)"));
  assert.match(click("2026-12-07(월)", remove.menu).reply, /2026-12-07\(월\) 삭제 완료/);
});
