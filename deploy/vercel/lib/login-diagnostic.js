const loginReasons = [
  ["credentials_rejected", /(?:사번|아이디|비밀번호|패스워드).{0,40}(?:일치하지|맞지 않|올바르지|잘못|틀렸|확인해|확인하)|로그인\s*정보.{0,25}(?:일치하지|잘못|확인)/i],
  ["account_locked", /(?:계정|사용자|로그인).{0,20}(?:잠금|잠겼|잠겨|차단|정지|횟수\s*초과)|비밀번호\s*(?:오류|실패)\s*횟수/i],
  ["password_change_required", /비밀번호.{0,20}(?:만료|변경이 필요|변경해|변경하셔야)/i],
  ["additional_verification", /(?:추가\s*인증|본인\s*인증|인증\s*번호|일회용\s*비밀번호|보안\s*문자|OTP|CAPTCHA)/i],
  ["access_restricted", /(?:접속|접근).{0,20}(?:제한|차단|허용되지)|(?:허용된|등록된)\s*(?:IP|기기)|보안\s*정책/i],
];

function classifyLoginText(text) {
  const normalized = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!normalized) return null;

  const securityReason = loginReasons.slice(1).find(([, pattern]) => pattern.test(normalized));
  if (securityReason) return securityReason[0];
  return loginReasons[0][1].test(normalized) ? loginReasons[0][0] : "unrecognized_message";
}

function findVisibleLoginControls(passwordSelector) {
  const visible = (element) => element && element.getClientRects().length > 0;
  const password = [...document.querySelectorAll(passwordSelector)].find(visible);
  if (!password) return {};

  const scope = password.closest("form") || document;
  const identifiers = [...scope.querySelectorAll('input[type="text"], input[type="email"], input[type="tel"], input[type="number"], input:not([type])')].filter(visible);
  const identifier = identifiers.find((entry) =>
    /사번|아이디|username|user.?id|emp/i.test([
      entry.placeholder, entry.name, entry.id, entry.autocomplete,
    ].join(" "))
  ) ?? (identifiers.length === 1 ? identifiers[0] : null);
  const button = [...scope.querySelectorAll('button, input[type="submit"], [role="button"], a')].find(
    (entry) => visible(entry) && (entry.innerText || entry.value || "").trim() === "로그인"
  );

  return { identifier, password, button };
}

async function readLoginMessage(page) {
  const messages = await page.evaluate(() =>
    [...document.querySelectorAll('[role="alert"], [role="alertdialog"], [role="dialog"], [aria-live="assertive"], .error-message, .invalid-feedback')]
      .filter((element) => element.getClientRects().length > 0)
      .slice(0, 10)
      .map((element) => element.innerText.trim().slice(0, 500))
  ).catch(() => []);

  const reasons = messages.map(classifyLoginText).filter(Boolean);
  return reasons.find((reason) => reason !== "unrecognized_message") ?? reasons[0] ?? null;
}

module.exports = { classifyLoginText, findVisibleLoginControls, readLoginMessage };
