const { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } = require("node:crypto");
const { classifyLoginText, findVisibleLoginControls, readLoginMessage } = require("../lib/login-diagnostic");
const { readCalendar, reservationUrl } = require("../lib/calendar");
const { inspectPage, loginRequired, loginSelector, openLoginAfterExpiry, sessionExpired,
  showCalendar } = require("../lib/calendar-navigation");
const { measureScanCpu } = require("../lib/scan-cpu");

const envelopeLifetime = 24 * 60 * 60 * 1000;

async function captureSession(page, key) {
  if (new URL(page.url()).origin !== reservationUrl.origin || loginRequired(page) || sessionExpired(page)) return undefined;
  const cookies = (await page.browserContext().cookies()).filter(({ domain }) => {
    const hostname = domain.replace(/^\./, "");
    return reservationUrl.hostname === hostname || reservationUrl.hostname.endsWith("." + hostname);
  });
  const webStorage = await page.evaluate(() => ({
    storage: { ...localStorage }, tabStorage: { ...sessionStorage },
  }));
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const clear = JSON.stringify({ cookies, ...webStorage, expiresAt: Date.now() + envelopeLifetime });
  const ciphertext = Buffer.concat([cipher.update(clear, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64url");
}

function openSession(value, key) {
  if (typeof value !== "string" || value.length > 128000) return null;
  try {
    const data = Buffer.from(value, "base64url");
    const decipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
    decipher.setAuthTag(data.subarray(12, 28));
    const state = JSON.parse(Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString("utf8"));
    return Date.now() < state.expiresAt ? state : null;
  } catch {
    return null;
  }
}

async function restoreSession(page, state) {
  if (!state) return null;
  if (state.cookies.length) await page.browserContext().setCookie(...state.cookies);
  return page.evaluateOnNewDocument((origin, storage, tabStorage) => {
    if (location.origin !== origin || window !== window.top) return;
    for (const [name, value] of Object.entries(storage)) localStorage.setItem(name, value);
    for (const [name, value] of Object.entries(tabStorage)) sessionStorage.setItem(name, value);
  }, reservationUrl.origin, state.storage, state.tabStorage ?? {});
}

async function signIn(page) {
  const controls = await page.evaluateHandle(findVisibleLoginControls, loginSelector);
  let dialogReason = null;
  const onDialog = async (dialog) => {
    dialogReason = classifyLoginText(dialog.message()) ?? "unexpected_dialog";
    await dialog.dismiss().catch(() => {});
  };
  page.on("dialog", onDialog);
  try {
    const [identifier, password, button] = await Promise.all(
      ["identifier", "password", "button"].map(async (name) => (await controls.getProperty(name)).asElement())
    );
    if (!identifier || !password || !button || !loginRequired(page)) return "login_controls_changed";
    await identifier.type(process.env.EZWEL_LOGIN_ID);
    await password.type(process.env.EZWEL_PASSWORD);
    const inputMatches = await page.evaluate((id, pass, expectedId, expectedPass) =>
      id.value === expectedId && pass.value === expectedPass,
    identifier, password, process.env.EZWEL_LOGIN_ID, process.env.EZWEL_PASSWORD);
    if (!inputMatches) return "login_input_mismatch";
    await button.click();
    await page.waitForFunction((origin, selector) =>
      location.origin !== origin || (!location.pathname.includes("/auth/login") && !document.querySelector(selector)),
    { polling: 200, timeout: 10000 }, reservationUrl.origin, loginSelector).catch(() => {});
    const reason = dialogReason ?? await readLoginMessage(page);
    if (reason) return reason;
    // The login form can lead to the mall home or directly back to the calendar.
    const url = new URL(page.url());
    if (url.origin !== reservationUrl.origin || loginRequired(page)) return "login_requires_action";
    const shown = url.pathname === reservationUrl.pathname ? await inspectPage(page) : await showCalendar(page);
    return shown === "calendar_visible" ? null : shown;
  } finally {
    page.off("dialog", onDialog);
    await controls.dispose();
  }
}

function isOperator(request) {
  const key = process.env.NAKROOM_CHECK_KEY;
  const provided = request.headers.authorization;
  if (!key || typeof provided !== "string") return false;
  const actual = Buffer.from(provided);
  const expected = Buffer.from("Bearer " + key);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

module.exports = async function handler(request, response) {
  response.setHeader("Cache-Control", "no-store");
  if (!isOperator(request)) return response.status(404).end();
  const region = process.env.VERCEL_REGION;
  const credentialsReady = Boolean(process.env.EZWEL_LOGIN_ID && process.env.EZWEL_PASSWORD);
  if (request.method === "GET") return response.json({ region, credentialsReady });
  if (request.method !== "POST") return response.status(405).end();
  const input = request.body;
  if (input?.action !== "scan") return response.status(400).end();

  const key = Buffer.from(process.env.NAKROOM_SESSION_KEY ?? "", "hex");
  if (key.length !== 32) return response.status(503).json({ region, status: "missing_session_key" });
  const state = openSession(input.session, key);
  const maySignIn = credentialsReady && input.allowLogin === true;
  if (!state && !maySignIn) {
    return response.json({ region, status: credentialsReady ? "login_required" : "credentials_needed" });
  }

  const cpu = measureScanCpu();
  const timings = {};
  const outcome = await queryCalendar(input, state, key, maySignIn, timings);
  return response.json({ region, ...outcome, scanCpuMs: cpu(), timings });
};

async function queryCalendar(input, state, key, maySignIn, timings) {
  let browser;
  let loginAttempted = false;
  let stage = "browser_start";
  let started = performance.now();
  function nextStage(next) {
    const now = performance.now();
    timings[stage] = Math.round(now - started);
    started = now;
    stage = next;
  }
  try {
    const { default: chromium } = await import("@sparticuz/chromium");
    const { default: puppeteer } = await import("puppeteer-core");
    browser = await puppeteer.launch({
      args: chromium.args, executablePath: await chromium.executablePath(), headless: "shell", timeout: 12000,
    });
    let page = await browser.newPage();
    nextStage("calendar_open");
    const script = await restoreSession(page, state);
    let shown = await showCalendar(page);
    if (script) await page.removeScriptToEvaluateOnNewDocument(script.identifier);
    if (shown === "session_expired") {
      if (!maySignIn) return { status: "login_required", loginAttempted };
      nextStage("login_open");
      ({ page, shown } = await openLoginAfterExpiry(browser, page));
    }
    if (shown === "login_required" && maySignIn) {
      nextStage("login");
      loginAttempted = true;
      const reason = await signIn(page);
      if (reason) return { status: "login_failed", reason, loginAttempted };
    } else if (shown !== "calendar_visible") {
      return { status: shown, loginAttempted };
    }

    nextStage("calendar_read");
    let scan;
    try {
      const watchDates = Array.isArray(input.watchDates) ? input.watchDates : [];
      scan = await readCalendar(page, undefined, watchDates);
    } catch {
      if (loginRequired(page) || sessionExpired(page)) return { status: "login_required", loginAttempted };
      nextStage("session_save");
      const session = await captureSession(page, key).catch(() => undefined);
      return { status: "calendar_incomplete", session, loginAttempted };
    }
    nextStage("session_save");
    const session = await captureSession(page, key).catch(() => undefined);
    return { status: "calendar_read", scan, session, loginAttempted };
  } catch {
    return { status: "scan_failed", stage, loginAttempted };
  } finally {
    nextStage("browser_close");
    if (browser) await browser.close().catch(() => {});
    nextStage("done");
  }
}
