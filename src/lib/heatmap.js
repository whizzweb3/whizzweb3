const DAY_MS = 86_400_000;
const WEEKS = 53;
const TOTAL_DAYS = WEEKS * 7; // 371 — always lands on a Sun→Sat grid

// Buckets tx timestamps (across any number of tx arrays) into UTC days and
// lays them out as a GitHub-style contribution grid: 53 week-columns of 7
// day-rows, ending on the upcoming Saturday.
export function buildHeatmap(txnGroups) {
  const now = new Date();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const todayDow = new Date(today).getUTCDay(); // 0 = Sun
  const gridEnd = today + (6 - todayDow) * DAY_MS;
  const gridStart = gridEnd - (TOTAL_DAYS - 1) * DAY_MS;

  const counts = new Map();
  for (const txns of txnGroups) {
    for (const tx of txns) {
      const ts = parseInt(tx.timeStamp, 10);
      if (!ts) continue;
      const dayKey = Math.floor((ts * 1000) / DAY_MS) * DAY_MS;
      if (dayKey < gridStart || dayKey > today) continue;
      counts.set(dayKey, (counts.get(dayKey) || 0) + 1);
    }
  }

  const cells = [];
  for (let t = gridStart; t <= gridEnd; t += DAY_MS) {
    cells.push({ date: t, count: t > today ? null : (counts.get(t) || 0) });
  }

  const weeks = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));

  const activeCounts = cells.filter((c) => c.count != null).map((c) => c.count);
  const maxCount = Math.max(1, ...activeCounts);
  const totalTx = activeCounts.reduce((a, b) => a + b, 0);
  const activeDaysCount = activeCounts.filter((c) => c > 0).length;

  return { weeks, maxCount, totalTx, activeDaysCount };
}

export function levelFor(count, maxCount) {
  if (!count) return 0;
  const p = count / maxCount;
  if (p > 0.75) return 4;
  if (p > 0.5) return 3;
  if (p > 0.25) return 2;
  return 1;
}
