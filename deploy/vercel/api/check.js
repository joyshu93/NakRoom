const { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } = require("node:crypto");
const { classifyLoginText, findVisibleLoginControls, readLoginMessage } = require("../lib/login-diagnostic");
const { daySelector, readCalendar, reservationUrl } = require("../lib/calendar");
const { measureScanCpu } = require("../lib/scan-cpu");

const loginSelector = 'input[type="password"]';
const envelopeLifetime = 24 * 60 * 60 * 1000;

async function captureSession(page, key) {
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

function loginRequired(page) {
  const url = new URL(page.url());
  return url.origin === reservationUrl.origin && url.pathname.includes("/auth/login");
}

async function showCalendar(page) {
  const result = await page.goto(reservationUrl.href, { waitUntil: "domcontentloaded", timeout: 12000 });
  if (result?.status() !== 200) return "calendar_request_failed";
  return inspectPage(page);
}

async function inspectPage(page) {
  await page.waitForSelector(daySelector + ", " + loginSelector, {
    visible: true, timeout: 6000,
  }).catch(() => {});
  const url = new URL(page.url());
  if (loginRequired(page)) return "login_required";
  if (url.origin !== reservationUrl.origin || url.pathname !== reservationUrl.pathname) {
    return "calendar_missing";
  }
  return await page.$(daySelector) ? "calendar_visible" : "calendar_missing";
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
  const outcome = await queryCalendar(input, state, key, maySignIn);
  return response.status(outcome.status === "scan_failed" ? 502 : 200).json({
    region, ...outcome, scanCpuMs: cpu(),
  });
};

async function queryCalendar(input, state, key, maySignIn) {
  let browser;
  let loginAttempted = false;
  let stage = "browser_start";
  try {
    const { default: chromium } = await import("@sparticuz/chromium");
    const { default: puppeteer } = await import("puppeteer-core");
    browser = await puppeteer.launch({
      args: chromium.args, executablePath: await chromium.executablePath(), headless: "shell", timeout: 12000,
    });
    const page = await browser.newPage();
    stage = "calendar_open";
    const script = await restoreSession(page, state);
    const shown = await showCalendar(page);
    if (script) await page.removeScriptToEvaluateOnNewDocument(script.identifier);
    if (shown === "login_required" && maySignIn) {
      stage = "login";
      loginAttempted = true;
      const reason = await signIn(page);
      if (reason) return { status: "login_failed", reason, loginAttempted };
    } else if (shown !== "calendar_visible") {
      return { status: shown, loginAttempted };
    }

    stage = "calendar_read";
    const session = await captureSession(page, key);
    try {
      const watchDates = Array.isArray(input.watchDates) ? input.watchDates : [];
      const scan = await readCalendar(page, undefined, watchDates);
      const refreshed = await captureSession(page, key);
      return { status: "calendar_read", scan, session: refreshed, loginAttempted };
    } catch {
      return { status: "calendar_incomplete", session, loginAttempted };
    }
  } catch {
    return { status: "scan_failed", stage, loginAttempted };
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}
