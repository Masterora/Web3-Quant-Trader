import { Link } from 'react-router-dom';
import type { DashboardData } from '../hooks/useWebSocket';

function fmt(n: number | undefined | null): string {
  return Number(n || 0).toFixed(2);
}

function timeAgo(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 60000) return Math.floor(diff / 1000) + 's ago';
  if (diff < 3600000) return Math.floor(diff / 60000) + 'm ago';
  if (diff < 86400000) return Math.floor(diff / 3600000) + 'h ago';
  return new Date(ts).toLocaleDateString();
}

export function OverviewPage({ data }: { data: DashboardData | null }) {
  if (!data) return <div className="empty">Connecting to trading engine...</div>;

  const snap = data.snapshot;
  const totalPnl = snap?.totalPnl || 0;
  const dailyPnl = snap?.dailyPnl || 0;

  return (
    <>
      <div className="stats-grid">
        <div className="card">
          <h3>Total Value</h3>
          <div className="value">${fmt(snap?.totalValueUSD)}</div>
          <div className={`sub ${totalPnl >= 0 ? 'positive' : 'negative'}`}>
            {totalPnl >= 0 ? '+' : ''}${fmt(totalPnl)} ({fmt(snap?.totalPnlPercent)}%)
          </div>
        </div>
        <div className="card">
          <h3>Daily P&L</h3>
          <div className={`value ${dailyPnl >= 0 ? 'positive' : 'negative'}`}>
            {dailyPnl >= 0 ? '+' : ''}${fmt(Math.abs(dailyPnl))}
          </div>
          <div className="sub">{fmt(snap?.dailyPnlPercent)}% today</div>
        </div>
        <div className="card">
          <h3>Win Rate / Trades</h3>
          <div className="value">{fmt(snap?.winRate)}%</div>
          <div className="sub">{snap?.totalTrades || 0} trades</div>
        </div>
        <div className="card">
          <h3>Max Drawdown</h3>
          <div className="value negative">{fmt(snap?.maxDrawdown)}%</div>
          <div className="sub">Sharpe: {fmt(snap?.sharpeRatio)}</div>
        </div>
      </div>

      <div className="two-col">
        <div className="card">
          <h3>Live Prices & Signals</h3>
          <div className="prices-grid">
            {data.prices && Object.entries(data.prices).map(([pair, price]) => {
              const sig = data.signals?.[pair];
              const sigClass = sig?.signal === 'BUY' ? 'signal-buy' : sig?.signal === 'SELL' ? 'signal-sell' : 'signal-hold';
              return (
                <div className="price-item" key={pair}>
                  <div>
                    <Link to={`/pair/${encodeURIComponent(pair)}`} className="pair" style={{ color: 'var(--blue)' }}>{pair}</Link>
                    <span className={sigClass}>{sig?.signal || 'WAIT'}</span>
                    <div className="strength-bar">
                      <div
                        className="strength-fill"
                        style={{
                          width: `${(sig?.strength || 0) * 100}%`,
                          background: sig?.signal === 'BUY' ? 'var(--green)' : sig?.signal === 'SELL' ? 'var(--red)' : 'var(--text2)',
                        }}
                      />
                    </div>
                  </div>
                  <div className="price">${Number(price).toFixed(2)}</div>
                </div>
              );
            })}
            {(!data.prices || Object.keys(data.prices).length === 0) && (
              <div className="empty">Waiting for price data...</div>
            )}
          </div>
        </div>

        <div className="card">
          <h3>Open Positions</h3>
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Pair</th><th>Side</th><th>Entry</th><th>Current</th><th>Amount</th><th>P&L</th><th>Strategy</th></tr>
              </thead>
              <tbody>
                {data.positions?.map((p: any, i: number) => (
                  <tr key={i}>
                    <td><Link to={`/pair/${encodeURIComponent(p.pair)}`} style={{ color: 'var(--blue)' }}>{p.pair}</Link></td>
                    <td className="positive">{p.side}</td>
                    <td>${fmt(p.entryPrice)}</td>
                    <td>${fmt(p.currentPrice)}</td>
                    <td>{Number(p.amount).toFixed(4)}</td>
                    <td className={p.unrealizedPnl >= 0 ? 'positive' : 'negative'}>
                      {p.unrealizedPnl >= 0 ? '+' : ''}${fmt(p.unrealizedPnl)} ({fmt(p.unrealizedPnlPercent)}%)
                    </td>
                    <td>{p.strategy}</td>
                  </tr>
                ))}
                {(!data.positions || data.positions.length === 0) && (
                  <tr><td colSpan={7} className="empty">No open positions</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <h3>Recent Trades</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Time</th><th>Pair</th><th>Side</th><th>Price</th><th>Amount</th><th>Value</th><th>Strategy</th><th>Status</th></tr>
            </thead>
            <tbody>
              {data.recentTrades?.slice(0, 30).map((t: any, i: number) => (
                <tr key={i}>
                  <td>{timeAgo(t.timestamp)}</td>
                  <td><Link to={`/pair/${encodeURIComponent(t.pair)}`} style={{ color: 'var(--blue)' }}>{t.pair}</Link></td>
                  <td className={t.side === 'BUY' ? 'signal-buy' : 'signal-sell'}>{t.side}</td>
                  <td>${fmt(t.price)}</td>
                  <td>{Number(t.amount).toFixed(4)}</td>
                  <td>${fmt(t.valueUSD)}</td>
                  <td>{t.strategy}</td>
                  <td style={{ color: t.status === 'confirmed' ? 'var(--green)' : t.status === 'failed' ? 'var(--red)' : 'var(--yellow)' }}>
                    {t.status}
                  </td>
                </tr>
              ))}
              {(!data.recentTrades || data.recentTrades.length === 0) && (
                <tr><td colSpan={8} className="empty">No trades yet</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
