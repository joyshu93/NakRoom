const assert = require("node:assert/strict");
const { test } = require("node:test");
const { reservationUrl } = require("./calendar");
const { loginRequired, openLoginAfterExpiry, showCalendar } = require("./calendar-navigation");

test("an expired reservation session opens the site's normal login page", async () => {
  const logout = new URL("/pc/common/info/auto-logout", reservationUrl.origin);
  const login = new URL("/pc/mypage/auth/login/pc/product/main/welfare-mall", reservationUrl.origin);
  const visits = [];
  let current;
  const page = {
    async goto(url) {
      visits.push(url);
      current = url === reservationUrl.href ? logout : login;
      return { status: () => 200 };
    },
    url: () => current.href,
    waitForSelector() {
      assert.equal(current.href, login.href);
      return Promise.resolve();
    },
  };
  assert.equal(await showCalendar(page), "session_expired");
  assert.equal(await openLoginAfterExpiry(page), "login_required");
  assert.equal(loginRequired(page), true);
  assert.deepEqual(visits, [reservationUrl.href, login.href]);
});

test("a login redirect away from the reservation site is not a login form", async () => {
  const page = {
    async goto() { return { status: () => 200 }; },
    url: () => "https://example.test/pc/mypage/auth/login",
    waitForSelector: async () => {},
  };
  assert.equal(await openLoginAfterExpiry(page), "login_unavailable");
  assert.equal(loginRequired(page), false);
});
