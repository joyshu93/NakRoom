const hourMs = 60 * 60 * 1000;
const hoursInWindow = 30 * 24;
const windowMs = hoursInWindow * hourMs;
const minimumSamples = 8;
const recentScanSeconds = 5.3;
export const activeMinutes = 20 * 60;
export const freeCpuHours = 4;

export function recordCpu(history = [], now, milliseconds) {
  const hour = Math.floor(now / hourMs);
  const active = history.filter(entry => entry.hour > hour - hoursInWindow);
  if (!Number.isFinite(milliseconds) || milliseconds <= 0 || milliseconds > 120000) return active;
  const last = active.at(-1);
  if (last?.hour === hour) {
    active[active.length - 1] = { hour, milliseconds: last.milliseconds + milliseconds, count: last.count + 1 };
  } else {
    active.push({ hour, milliseconds, count: 1 });
  }
  return active;
}

export function usageSummary(history, now) {
  let total = 0;
  let recent = 0;
  let recentCount = 0;
  const shift = Math.floor(now / hourMs);
  for (const entry of history ?? []) {
    if (entry.hour <= shift - hoursInWindow || entry.hour > shift) continue;
    total += entry.milliseconds;
    if (entry.hour > shift - 7 * 24) {
      recent += entry.milliseconds;
      recentCount += entry.count;
    }
  }
  return {
    measuredCpuHours: total / hourMs,
    samples: recentCount,
    secondsPerScan: recentCount >= minimumSamples ? Math.max(recentScanSeconds, recent / recentCount / 1000) : recentScanSeconds,
  };
}

export function estimatedCpuHours(interval, secondsPerScan = recentScanSeconds) {
  return Math.ceil(activeMinutes / interval) * 30 * secondsPerScan / 3600;
}

export function quotaWarning(usage, interval, now, previous) {
  if (previous && previous + windowMs > now) return null;
  if (usage.measuredCpuHours >= 3.2) {
    return `무료 한도 근접 · NakRoom 최근 30일 조회 CPU 약 ${usage.measuredCpuHours.toFixed(2)}시간 / 4시간`;
  }
  const estimate = estimatedCpuHours(interval, usage.secondsPerScan);
  if (usage.samples >= minimumSamples && estimate >= 3.8) {
    return `무료 한도 근접 예상 · 현재 ${interval}분 간격에서 30일 CPU 약 ${estimate.toFixed(2)}시간 / 4시간`;
  }
  return null;
}
