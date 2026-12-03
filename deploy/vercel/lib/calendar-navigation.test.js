const assert = require("node:assert/strict");
const { test } = require("node:test");
const { reservationUrl } = require("./calendar");
const { loginRequired, openLoginAfterExpiry, showCalendar } = require("./calendar-navigation");

test("an expired reservation session opens the site's normal login page in a fresh browser context", async () => {
  const logout = new URL("/pc/common/info/auto-logout", reservationUrl.origin);
  const login = new URL("/pc/mypage/auth/login/pc/product/main/welfare-mall", reservationUrl.origin);
  const visits = [];
  let expiredClosed = false;
  const expired = {
    async goto(url) {
      visits.push(url);
      return { status: () => 200 };
    },
    url: () => logout.href,
    async close() { expiredClosed = true; },
  };
  const fresh = {
    async goto(url) {
      assert.equal(expiredClosed, true);
      visits.push(url);
      return { status: () => 200 };
    },
    url: () => login.href,
    waitForSelector: async () => {},
  };
  const browser = { createBrowserContext: async () => ({ newPage: async () => fresh }) };
  assert.equal(await showCalendar(expired), "session_expired");
  assert.deepEqual(await openLoginAfterExpiry(browser, expired), { page: fresh, shown: "login_required" });
  assert.equal(loginRequired(fresh), true);
  assert.deepEqual(visits, [reservationUrl.href, login.href]);
});

test("a login redirect away from the reservation site is not a login form", async () => {
  const page = {
    async goto() { return { status: () => 200 }; },
    url: () => "https://example.test/pc/mypage/auth/login",
    waitForSelector: async () => {},
  };
  const browser = { createBrowserContext: async () => ({ newPage: async () => page }) };
  assert.equal((await openLoginAfterExpiry(browser, { close: async () => {} })).shown, "login_unavailable");
  assert.equal(loginRequired(page), false);
});
