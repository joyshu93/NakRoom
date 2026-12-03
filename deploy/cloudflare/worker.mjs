import { DurableObject } from "cloudflare:workers";
import { applyScan } from "./availability.mjs";
import { applyCommand, settingsFor, shouldScan } from "./settings.mjs";

const reservationUrl = "https://korailretail.ezwel.com/pc/lodgement/corporate-lodge/reservation/guest/1003" +
  "?seasDivCd=1001&ldgPksnPlcyNo=1&ldgOrdAplNos=1&ldgClntRgmNo=2078&accmBrCd=11966";
const loginCooldown = 24 * 60 * 60 * 1000;
const json = (data) => Response.json(data, { headers: { "Cache-Control": "no-store" } });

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
    if (!authorized(request, env)) return new Response(null, { status: 404 });
    const path = new URL(request.url).pathname;
    if (request.method === "POST" && path === "/command") {
      return monitor(env).fetch("https://internal/command", { method: "POST", body: await request.text() });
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
    if (path === "/status") {
      const state = await this.ctx.storage.get("monitor");
      const settings = settingsFor(await this.ctx.storage.get("settings"), Date.now());
      return json({ status: state?.status ?? "waiting", lastChecked: state?.lastChecked ?? null,
        availableEntries: state?.availableEntries ?? null, pendingMessages: state?.outbox.length ?? 0,
        interval: settings.interval, additionalDateCount: settings.dates.length,
        pendingDateCount: state?.pendingDateCount ?? 0, checking: Boolean(this.running) });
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
      this.running = this.run(settings.dates).finally(() => { this.running = null; });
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
      if (error?.status === "scan_failed") return { status: "scan_failed", loginAttempted: error.loginAttempted };
      return { status: "vercel_unavailable" };
    }
    return response.json();
  }

  async command(request) {
    const input = await request.json().catch(() => null);
    if (!Number.isSafeInteger(input?.updateId) || typeof input?.text !== "string" ||
        input.text.length > 1500) return new Response(null, { status: 400 });
    return json(await this.ctx.storage.transaction(async storage => {
      const recent = await storage.get("recentCommands") ?? [];
      const handled = recent.find(entry => entry.updateId === input.updateId);
      if (handled) return { reply: handled.reply };
      const now = Date.now();
      const settings = settingsFor(await storage.get("settings"), now);
      const result = applyCommand(settings, input.text, now);
      if (!result) return { reply: null };
      await storage.put("settings", result.settings);
      recent.push({ updateId: input.updateId, reply: result.reply });
      await storage.put("recentCommands", recent.slice(-32));
      return { reply: result.reply };
    }));
  }

  async run(watchDates) {
    const now = Date.now();
    const state = await this.ctx.storage.get("monitor") ?? {
      availability: [], outbox: [], session: null, nextLogin: 0, loginNotice: false,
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
    if (result.session && ["calendar_read", "calendar_incomplete"].includes(result.status)) {
      state.nextLogin = 0;
      state.loginNotice = false;
      state.session = result.session;
    } else if (allowLogin && result.status !== "vercel_unavailable" && !result.loginAttempted) {
      state.nextLogin = 0;
    }
    if (result.status === "calendar_read") {
      state.availableEntries = result.scan.rooms.filter(room => room.count > 0).length;
      state.pendingDateCount = result.scan.pendingDates?.length ?? 0;
      const { availability, messages } = applyScan(state.availability, result.scan);
      state.availability = availability;
      for (const message of messages) state.outbox.push({ type: "room", text: message });
    } else {
      if (["login_failed", "login_required"].includes(result.status)) {
        state.session = null;
        if (!state.loginNotice) {
          state.loginNotice = true;
          state.outbox.push({ type: "login", text: "이지웰 로그인이 필요해 예약 달력을 읽지 못했습니다." });
        }
      }
    }
    await this.ctx.storage.put("monitor", state);

    // Send a single Telegram message per batch and keep unsent entries for the next run.
    if (state.outbox.length) {
      const batch = [];
      let length = 0;
      for (const entry of state.outbox) {
        length += entry.text.length + 1;
        if (length > 3200) break;
        batch.push(entry);
      }
      const sections = batch.map(entry => entry.text);
      if (batch.some(entry => entry.type === "room")) sections.push("예약 페이지 " + reservationUrl);
      const text = ["낙산연수원 알림", ...sections].join("\n");
      const sent = await this.vercel({ action: "notify", text }).catch(() => null);
      if (sent?.status === "sent") {
        state.outbox.splice(0, batch.length);
        await this.ctx.storage.put("monitor", state);
      }
    }
    return { status: state.status, availableEntries: state.availableEntries ?? null,
      pendingMessages: state.outbox.length };
  }
}
