import { buildHeatmap, levelFor } from '../../lib/heatmap.js';

function cellDate(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

export default function Heatmap({ normalTxns, internalTxns, tokenTxns }) {
  const { weeks, maxCount, totalTx, activeDaysCount } = buildHeatmap([normalTxns, internalTxns, tokenTxns]);
  let lastMonth = null;

  return (
    <div className="dtable" style={{ marginTop: 12 }}>
      <div className="dtable-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span>Activity — last 12 months</span>
        <span style={{ fontSize: 10, color: 'var(--text-3)', fontWeight: 400 }}>
          {totalTx.toLocaleString()} txns · {activeDaysCount} active days
        </span>
      </div>
      <div style={{ padding: '24px 20px 18px', overflowX: 'auto' }}>
        <div style={{ display: 'flex', gap: 3 }}>
          {weeks.map((week, wi) => {
            const firstReal = week.find((c) => c.count !== null);
            let monthLabel = null;
            if (firstReal) {
              const m = new Date(firstReal.date).getUTCMonth();
              if (m !== lastMonth) {
                monthLabel = new Date(firstReal.date).toLocaleString('en', { month: 'short', timeZone: 'UTC' });
                lastMonth = m;
              }
            }
            return (
              <div key={wi} style={{ display: 'flex', flexDirection: 'column', gap: 3, position: 'relative' }}>
                {monthLabel && (
                  <span style={{ position: 'absolute', top: -16, fontSize: 9, color: 'var(--text-3)', whiteSpace: 'nowrap' }}>
                    {monthLabel}
                  </span>
                )}
                {week.map((cell, di) => (
                  <div
                    key={di}
                    title={cell.count == null ? undefined : `${cellDate(cell.date)} · ${cell.count} txn${cell.count !== 1 ? 's' : ''}`}
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: 2,
                      background: cell.count == null
                        ? 'transparent'
                        : cell.count === 0
                          ? 'var(--rule)'
                          : `rgba(106,240,176,${0.25 + levelFor(cell.count, maxCount) * 0.18})`,
                    }}
                  />
                ))}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
