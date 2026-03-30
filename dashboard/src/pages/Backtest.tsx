import { useState } from 'react';
import { useApi } from '../hooks/useApi';

export function BacktestPage() {
  const { fetchApi, loading } = useApi();
  const [pair, setPair] = useState('WETH/USDC');
  const [strategy, setStrategy] = useState('ma_crossover');
  const [days, setDays] = useState(30);
  const [capital, setCapital] = useState(10000);
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState('');

  const runBacktest = async () => {
    setError('');
    setResult(null);
    try {
      const res = await fetchApi('/api/backtest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pair, strategy, days, initialCapital: capital }),
      });
      setResult(res);
    } catch (err: any) {
      setError(err.message || 'Backtest failed');
    }
  };

  return (
    <>
      <div className="card" style={{ marginBottom: 16 }}>
        <h3>Run Backtest</h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12, marginTop: 12 }}>
          <div className="form-group">
            <label>Pair</label>
            <input value={pair} onChange={e => setPair(e.target.value)} />
          </div>
          <div className="form-group">
            <label>Strategy</label>
            <select value={strategy} onChange={e => setStrategy(e.target.value)}>
              <option value="ma_crossover">MA Crossover</option>
              <option value="rsi">RSI</option>
              <option value="macd">MACD</option>
              <option value="bollinger">Bollinger</option>
              <option value="combined">Combined</option>
              <option value="cross_chain_arb">Cross-Chain Arb</option>
              <option value="ml_ensemble">ML Ensemble</option>
              <option value="sentiment">Sentiment</option>
            </select>
          </div>
          <div className="form-group">
            <label>Days</label>
            <input type="number" value={days} onChange={e => setDays(Number(e.target.value))} />
          </div>
          <div className="form-group">
            <label>Initial Capital ($)</label>
            <input type="number" value={capital} onChange={e => setCapital(Number(e.target.value))} />
          </div>
        </div>
        <button className="btn primary" onClick={runBacktest} disabled={loading} style={{ marginTop: 8 }}>
          {loading ? 'Running...' : 'Run Backtest'}
        </button>
        {error && <div style={{ color: 'var(--red)', marginTop: 8 }}>{error}</div>}
      </div>

      {result && (
        <>
          <div className="stats-grid">
            <div className="card">
              <h3>Total Return</h3>
              <div className={`value ${result.metrics.totalReturnPercent >= 0 ? 'positive' : 'negative'}`}>
                {result.metrics.totalReturnPercent >= 0 ? '+' : ''}{result.metrics.totalReturnPercent.toFixed(2)}%
              </div>
              <div className="sub">${result.metrics.totalReturn.toFixed(2)}</div>
            </div>
            <div className="card">
              <h3>Sharpe Ratio</h3>
              <div className="value">{result.metrics.sharpeRatio.toFixed(2)}</div>
              <div className="sub">Sortino: {result.metrics.sortinoRatio.toFixed(2)}</div>
            </div>
            <div className="card">
              <h3>Win Rate</h3>
              <div className="value">{(result.metrics.winRate * 100).toFixed(1)}%</div>
              <div className="sub">{result.trades} trades | PF: {result.metrics.profitFactor.toFixed(2)}</div>
            </div>
            <div className="card">
              <h3>Max Drawdown</h3>
              <div className="value negative">{result.metrics.maxDrawdown.toFixed(2)}%</div>
              <div className="sub">Avg win: ${result.metrics.avgWin.toFixed(2)} / Avg loss: ${result.metrics.avgLoss.toFixed(2)}</div>
            </div>
          </div>

          <div className="card" style={{ marginTop: 16 }}>
            <h3>Equity Curve</h3>
            <div style={{ height: 200, display: 'flex', alignItems: 'flex-end', gap: 1, paddingTop: 16 }}>
              {result.equityCurve && (() => {
                const values = result.equityCurve.map((p: any) => p.value);
                const min = Math.min(...values);
                const max = Math.max(...values);
                const range = max - min || 1;
                // Sample to max 200 bars
                const step = Math.max(1, Math.floor(values.length / 200));
                const sampled = values.filter((_: any, i: number) => i % step === 0);
                return sampled.map((v: number, i: number) => (
                  <div
                    key={i}
                    style={{
                      flex: 1,
                      height: `${((v - min) / range) * 100}%`,
                      minHeight: 2,
                      background: v >= capital ? 'var(--green)' : 'var(--red)',
                      borderRadius: '1px 1px 0 0',
                      opacity: 0.8,
                    }}
                  />
                ));
              })()}
            </div>
          </div>
        </>
      )}
    </>
  );
}
