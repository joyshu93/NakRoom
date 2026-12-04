import { DurableObject } from "cloudflare:workers";
import { formatReport, queueReports } from "./availability.mjs";
import { calendarPage } from "./calendar-page.mjs";
import { communityCommand, communityFor, ownerKey, recipients } from "./community.mjs";
import { mainKeyboard } from "./menu.mjs";
import { applyCommand, isDate, isoDay, settingsFor, shouldScan } from "./settings.mjs";
import { calendarIdentity, handleWebhook, manageWebhook, sendTelegram } from "./telegram.mjs";
import { quotaWarning, recordCpu, usageSummary } from "./usage.mjs";

const loginCooldown = 24 * 60 * 60 * 1000;
const json = (data, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
const menuKey = (chatId) => "menu:" + (chatId ?? ownerKey);

function monitor(env) {
  return env.NAKROOM.get(env.NAKROOM.idFromName("monitor"));
}

function authorized(request, env) {
  const provided = request.headers.get("Authorization");
  if (!provided || !env.NAKROOM_CHECK_KEY) return false;
  const actual = new TextEncoder().encode(provided);
  const expected = new TextEncoder().encode("Bearer " + env.NAKROOM_CHECK_KEY);
  return actual.length === expected.length && crypto.subtle.timingSafeEqual(actual, expected);
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path === "/telegram" && request.method === "POST") {
      return handleWebhook(request, env, body =>
        monitor(env).fetch("https://internal/command", { method: "POST", body: JSON.stringify(body) }));
    }
    if (path === "/calendar" && request.method === "GET") return calendarPage();
    if (path === "/calendar/dates" && request.method === "POST") {
      if (Number(request.headers.get("Content-Length")) > 16384) return json({ error: "invalid_request" }, 413);
      const input = await request.json().catch(() => null);
      const identity = await calendarIdentity(input?.initData, env);
      if (!identity) return json({ error: "telegram_required" }, 401);
      if (input.date !== undefined && !isDate(input.date)) return json({ error: "invalid_date" }, 400);
      return monitor(env).fetch("https://internal/calendar/dates", {
        method: "POST", body: JSON.stringify({ ...identity, date: input.date }),
      });
    }
    if (!authorized(request, env)) return new Response(null, { status: 404 });
    if (path === "/telegram" && ["GET", "PUT"].includes(request.method)) {
      return manageWebhook(request, env);
    }
    if ((request.method === "POST" && path === "/run") ||
        (request.method === "GET" && path === "/status")) {
      return monitor(env).fetch("https://internal" + path, { method: request.method });
    }
    return new Response(null, { status: 404 });
  },
  async scheduled(controller, env) {
    if (!env.NAKROOM_CHECK_KEY) return;
    await monitor(env).fetch("https://internal/scheduled", {
      method: "POST", body: String(controller.scheduledTime),
    });
  },
};

export class NakRoomMonitor extends DurableObject {
  running = null;

  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === "/command") return this.command(request);
    if (path === "/calendar/dates") return this.calendarDates(request);
    if (path === "/status") {
      const state = await this.ctx.storage.get("monitor");
      const { settings, community } = await this.subscriptions();
      const usage = usageSummary(state?.scanCpuHistory, Date.now());
      return json({ status: state?.status ?? "waiting", lastChecked: state?.lastChecked ?? null,
        availableEntries: state?.availableEntries ?? null, pendingMessages: state?.outbox.length ?? 0,
        interval: settings.interval, additionalDateCount: settings.dates.length,
        pendingDateCount: state?.pendingDateCount ?? 0, checking: Boolean(this.running),
        memberCount: community.members.length, lastSuccessfulCheck: state?.lastSuccessfulCheck ?? null,
        lastOwnerAlert: state?.lastAlerts?.[ownerKey] ?? null, lastScanCpuMs: state?.lastScanCpuMs ?? null,
        lastScanTimings: state?.lastScanTimings ?? null,
        scanCpuSamples: usage.samples, measuredCpuHours: usage.measuredCpuHours });
    }
    const settings = settingsFor(await this.ctx.storage.get("settings"), Date.now());
    if (path === "/scheduled") {
      const timestamp = Number(await request.text());
      if (!Number.isSafeInteger(timestamp) || !shouldScan(timestamp, settings.interval)) {
        return json({ status: "outside_schedule" });
      }
      const claimed = await this.ctx.storage.transaction(async storage => {
        const slot = Math.floor(timestamp / 60000);
        if (slot <= (await storage.get("scheduledSlot") ?? -1)) return false;
        await storage.put("scheduledSlot", slot);
        return true;
      });
      if (!claimed) return json({ status: "already_scheduled" });
    }
    if (!this.running) {
      this.running = this.run().finally(() => { this.running = null; });
    }
    return json(await this.running);
  }

  async vercel(body) {
    const response = await fetch(this.env.NAKROOM_VERCEL_ENDPOINT, {
      method: "POST", redirect: "manual", signal: AbortSignal.timeout(65000),
      headers: {
        "Content-Type": "application/json", Authorization: "Bearer " + this.env.NAKROOM_CHECK_KEY,
      },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => null);
      if (error?.status === "scan_failed") {
        return { status: "scan_failed", loginAttempted: error.loginAttempted, scanCpuMs: error.scanCpuMs };
      }
      if (response.status === 402 || /^(DEPLOYMENT_PAUSED|QUOTA_EXCEEDED|LIMIT_EXCEEDED)$/
        .test(response.headers.get("x-vercel-error") ?? "")) {
        return { status: "vercel_limited", loginAttempted: false };
      }
      return { status: "vercel_unavailable" };
    }
    return response.json();
  }

  async command(request) {
    const input = await request.json().catch(() => null);
    const isButton = input?.callbackData !== undefined;
    const validInput = isButton ? typeof input.callbackData === "string" && input.callbackData.length <= 64
      : typeof input?.text === "string" && input.text.length <= 1500;
    if (!Number.isSafeInteger(input?.updateId) || !validInput ||
        typeof input.chatId !== "string" || !/^[1-9]\d{0,15}$/.test(input.chatId) ||
        typeof input.isOwner !== "boolean") return new Response(null, { status: 400 });
    return json(await this.ctx.storage.transaction(async storage => {
      const recent = await storage.get("recentCommands") ?? [];
      const handled = recent.find(entry => entry.updateId === input.updateId && entry.chatId === input.chatId);
      if (handled) return handled.result;
      const now = Date.now();
      const settings = settingsFor(await storage.get("settings"), now);
      const community = communityFor(await storage.get("community"));
      const monitoring = !isButton && (input.isOwner || input.text.trim() === "내 감시 날짜" || /^\/status(?:@\w+)?(?:\s|$)/.test(input.text))
        ? await storage.get("monitor") : null;
      const key = menuKey(input.isOwner ? undefined : input.chatId);
      const command = communityCommand(settings, community, input, now, monitoring, await storage.get(key));
      if (!command) return { reply: null };
      const { menu, ...result } = command;
      await storage.put("settings", settings);
      await storage.put("community", community);
      await storage.put(key, menu ?? null);
      recent.push({ updateId: input.updateId, chatId: input.chatId, result });
      await storage.put("recentCommands", recent.slice(-32));
      return result;
    }));
  }

  async subscriptions(now = Date.now()) {
    const stored = await this.ctx.storage.get(["settings", "community"]);
    const community = communityFor(stored.get("community"));
    const members = community.members.map(member => ({ ...member, dates: settingsFor(member, now).dates }));
    return { settings: settingsFor(stored.get("settings"), now), community: { ...community, members } };
  }

  async calendarDates(request) {
    const { chatId, isOwner, date } = await request.json();
    return this.ctx.storage.transaction(async storage => {
      const now = Date.now();
      const today = isoDay.format(new Date(now));
      const community = isOwner ? null : communityFor(await storage.get("community"));
      const member = community?.members.find(entry => entry.chatId === chatId);
      if (!isOwner && !member) return json({ error: "not_registered" }, 403);
      const settings = settingsFor(isOwner ? await storage.get("settings") : member, now);
      if (!date) return json({ today, dates: settings.dates });

      const before = settings.dates.length;
      const { reply } = applyCommand(settings, "/add " + date, now, isOwner);
      if (settings.dates.length > before) {
        if (isOwner) await storage.put("settings", settings);
        else {
          member.dates = settings.dates;
          await storage.put("community", community);
        }
      }
      return json({ today, dates: settings.dates, reply });
    });
  }

  async run() {
    const now = Date.now();
    const { settings, community } = await this.subscriptions(now);
    const watchDates = [...new Set([...settings.dates, ...community.members.flatMap(member => member.dates)])];
    const state = await this.ctx.storage.get("monitor") ?? {
      outbox: [], session: null, nextLogin: 0,
    };
    state.lastChecked = new Date(now).toISOString();

    // A network timeout can occur after form submission. Keep the cooldown across interruptions
    // until a response establishes whether the site accepted or received a login attempt.
    const allowLogin = now >= state.nextLogin;
    if (allowLogin) {
      state.nextLogin = now + loginCooldown;
      await this.ctx.storage.put("monitor", state);
    }
    let result;
    try {
      result = await this.vercel({ action: "scan", session: state.session, allowLogin, watchDates });
    } catch {
      result = { status: "vercel_unavailable", loginAttempted: allowLogin };
    }

    state.status = result.status;
    state.lastScanCpuMs = Number.isFinite(result.scanCpuMs) ? result.scanCpuMs : null;
    state.lastScanTimings = result.timings ?? null;
    state.scanCpuHistory = recordCpu(state.scanCpuHistory, now, state.lastScanCpuMs);
    if (result.session && ["calendar_read", "calendar_incomplete"].includes(result.status)) {
      state.nextLogin = 0;
      state.session = result.session;
    } else if (allowLogin && result.status !== "vercel_unavailable" && !result.loginAttempted) {
      state.nextLogin = 0;
    }
    const current = await this.subscriptions();
    if (result.status === "calendar_read" && Array.isArray(result.scan?.defaultDates)) {
      state.lastSuccessfulCheck = state.lastChecked;
      state.defaultDates = result.scan.defaultDates;
      state.availableEntries = result.scan.rooms.filter(room => room.count > 0).length;
      state.pendingDates = result.scan.pendingDates ?? [];
      state.pendingDateCount = state.pendingDates.length;
      queueReports(state, result.scan, recipients(current.settings, current.community, state.defaultDates), watchDates);
    } else if (result.status === "calendar_read") {
      state.status = "calendar_incomplete";
    } else {
      if (["login_failed", "login_required"].includes(result.status)) {
        state.session = null;
      }
    }
    this.queueNotices(state, current.settings, now);
    await this.ctx.storage.put("monitor", state);
    if (state.outbox.length) await this.flushAlerts(state);
    return { status: state.status, availableEntries: state.availableEntries ?? null,
      pendingMessages: state.outbox.length };
  }

  queueNotices(state, settings, now) {
    if (state.status === "calendar_read") {
      state.failedChecks = 0;
      state.outageNotified = false;
      state.outbox = state.outbox.filter(entry => entry.kind !== "outage" && entry.type !== "login");
    } else {
      state.failedChecks = (state.failedChecks ?? 0) + 1;
      const notices = {
        login_failed: "이지웰 로그인 필요 · 조회 중단",
        login_required: "이지웰 로그인 필요 · 조회 중단",
        login_unavailable: "이지웰 로그인 화면 접근 실패 · 조회 중단",
        credentials_needed: "이지웰 로그인 설정 필요 · 조회 중단",
        vercel_limited: "Vercel 실행 제한 · 조회 중단",
      };
      const message = notices[state.status] ?? (state.failedChecks >= 2 ? "예약 달력 조회 연속 실패 · 관리자 확인 필요" : null);
      if (message && !state.outageNotified) {
        state.outageNotified = true;
        state.outbox.unshift({ type: "notice", kind: "outage", text: message });
      }
    }
    const warning = quotaWarning(usageSummary(state.scanCpuHistory, now), settings.interval, now, state.lastQuotaWarning);
    if (warning) {
      state.lastQuotaWarning = now;
      state.outbox.unshift({ type: "notice", kind: "quota", text: warning });
    }
  }

  async flushAlerts(state) {
    const remaining = [];
    const lastAlerts = state.lastAlerts ?? {};
    let sends = 0;
    for (const queued of state.outbox) {
      if (!["report", "login", "notice"].includes(queued.type)) continue;
      if (queued.type === "report" && state.status !== "calendar_read") {
        remaining.push(queued);
        continue;
      }
      const key = queued.recipient ?? ownerKey;
      const latest = await this.subscriptions();
      const viewer = recipients(latest.settings, latest.community, state.defaultDates).find(entry => entry.key === key);
      if (!viewer) continue;
      const messages = queued.type === "report" ? formatReport(queued, viewer.dates) : [queued.text];
      if (!messages.length) continue;
      const menu = await this.ctx.storage.get(menuKey(viewer.chatId));
      const keyboard = menu ? undefined : mainKeyboard(key === ownerKey);
      let delivered = true;
      for (const text of messages) {
        if (sends >= 20) {
          delivered = false;
          break;
        }
        sends++;
        const sent = await sendTelegram(this.env, viewer.chatId, text, keyboard);
        if (!sent) {
          delivered = false;
          break;
        }
        lastAlerts[key] = new Date().toISOString();
      }
      if (!delivered) remaining.push(queued);
    }
    state.outbox = remaining;
    state.lastAlerts = lastAlerts;
    await this.ctx.storage.put("monitor", state);
  }
}
