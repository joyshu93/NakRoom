import assert from "node:assert/strict";
import { test } from "node:test";
import { quotaWarning, recordCpu, usageSummary } from "./usage.mjs";

test("counts scans in a 30-day window and warns once when recent measured scans project near the quota", () => {
  const now = Date.parse("2026-12-03T15:00:00+09:00");
  const day = 86400000;
  let records = recordCpu(undefined, now - 30 * day, 5000);
  records = recordCpu(records, now - 8 * day, 6000);
  for (let i = 0; i < 7; i++) records = recordCpu(records, now, 6000);
  assert.equal(quotaWarning(usageSummary(records, now), 15, now), null);
  records = recordCpu(records, now, 6000);
  const usage = usageSummary(records, now);
  assert.equal(usage.measuredCpuHours, 54000 / 3600000);
  assert.equal(usage.samples, 8);
  assert.match(quotaWarning(usage, 15, now), /30일 CPU 약 4.00시간/);
  assert.equal(quotaWarning(usage, 15, now, now - day), null);
  assert.match(quotaWarning({ ...usage, measuredCpuHours: 3.4 }, 15, now), /3.40시간/);
});
