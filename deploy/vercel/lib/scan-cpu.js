const { readFileSync } = require("node:fs");

function readGroupCpu() {
  try {
    const counters = readFileSync("/sys/fs/cgroup/cpu.stat", "utf8");
    return Number(/^usage_usec (\d+)$/m.exec(counters)?.[1]);
  } catch {
    return NaN;
  }
}

function readWaitedChildCpu() {
  try {
    const stats = readFileSync("/proc/self/stat", "utf8");
    const values = stats.slice(stats.lastIndexOf(")") + 2).split(" ");
    // Linux exposes process CPU counters in units of 1/100 second.
    return (Number(values[13]) + Number(values[14])) * 10000;
  } catch {
    return NaN;
  }
}

function measureScanCpu() {
  const groupStart = readGroupCpu();
  const childrenStart = readWaitedChildCpu();
  const start = process.cpuUsage();
  return () => {
    const groupCpu = readGroupCpu() - groupStart;
    if (Number.isFinite(groupCpu) && groupCpu > 0) return Math.round(groupCpu / 1000);
    const childCpu = readWaitedChildCpu() - childrenStart;
    if (!Number.isFinite(childCpu)) return undefined;
    const ownCpu = process.cpuUsage(start);
    return Math.round((ownCpu.user + ownCpu.system + Math.max(0, childCpu)) / 1000);
  };
}

module.exports = { measureScanCpu };
