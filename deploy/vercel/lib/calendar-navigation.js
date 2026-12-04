const { daySelector, reservationUrl } = require("./calendar");

const loginSelector = 'input[type="password"]';
const mallHome = "/pc/product/main/welfare-mall";
const loginUrl = new URL("/pc/mypage/auth/login" + mallHome, reservationUrl.origin);
const autoLogoutPath = "/pc/common/info/auto-logout";
const navigation = { waitUntil: "domcontentloaded", timeout: 12000 };

function loginRequired(page) {
  const url = new URL(page.url());
  return url.origin === reservationUrl.origin && url.pathname.includes("/auth/login");
}

function sessionExpired(page) {
  const url = new URL(page.url());
  return url.origin === reservationUrl.origin && url.pathname === autoLogoutPath;
}

async function inspectPage(page) {
  if (sessionExpired(page)) return "session_expired";
  await page.waitForSelector(daySelector + ", " + loginSelector, {
    visible: true, timeout: 6000,
  }).catch(() => {});
  if (sessionExpired(page)) return "session_expired";
  if (loginRequired(page)) return "login_required";
  const url = new URL(page.url());
  if (url.origin !== reservationUrl.origin || url.pathname !== reservationUrl.pathname) {
    return "calendar_missing";
  }
  return await page.$(daySelector) ? "calendar_visible" : "calendar_missing";
}

async function showCalendar(page) {
  const response = await page.goto(reservationUrl.href, navigation);
  if (response?.status() !== 200) return "calendar_request_failed";
  return inspectPage(page);
}

async function openLoginAfterExpiry(browser, expiredPage) {
  // The auto-logout document and its expired cookies can interrupt a login in the same context.
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await expiredPage.close().catch(() => {});
  const response = await page.goto(loginUrl.href, navigation);
  if (response?.status() !== 200) return { page, shown: "login_unavailable" };
  const landing = new URL(page.url());
  const shown = landing.origin === reservationUrl.origin && landing.pathname === mallHome
    ? await showCalendar(page) : await inspectPage(page);
  return { page, shown: ["login_required", "calendar_visible"].includes(shown) ? shown : "login_unavailable" };
}

module.exports = { inspectPage, loginRequired, loginSelector, openLoginAfterExpiry, sessionExpired, showCalendar };
