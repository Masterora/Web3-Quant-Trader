import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi } from '../hooks/useApi';
import { EquityCurveChart, type EquityPoint } from '../components/EquityCurve';

const strategyOptions = [
  { value: 'ma_crossover', label: 'MA Crossover' },
  { value: 'rsi', label: 'RSI' },
  { value: 'macd', label: 'MACD' },
  { value: 'bollinger', label: 'Bollinger' },
  { value: 'combined', label: 'Combined' },
  { value: 'cross_chain_arb', label: 'Cross-Chain Arb' },
  { value: 'ml_ensemble', label: 'ML Ensemble' },
  { value: 'sentiment', label: 'Sentiment' },
];

const COMPARE_COLORS = ['#58a6ff', '#3fb950', '#f85149', '#d29922', '#bc8cff', '#39d2c0'];

interface CompareResult {
  strategy: string;
  label: string;
  color: string;
  equityCurve: EquityPoint[];
  metrics: {
    totalReturnPercent: number;
    sharpeRatio: number;
    maxDrawdown: number;
    winRate: number;
    totalTrades: number;
    profitFactor: number;
  };
}

export function BacktestComparePage() {
  const { fetchApi, loading } = useApi();
  const [pair, setPair] = useState('WETH/USDC');
  const [days, setDays] = useState(30);
  const [capital, setCapital] = useState(10000);
  const [selectedStrategies, setSelectedStrategies] = useState<string[]>(['ma_crossover', 'rsi']);
  const [results, setResults] = useState<CompareResult[]>([]);
  const [error, setError] = useState('');
  const [runningCount, setRunningCount] = useState(0);

  const toggleStrategy = (value: string) => {
    setSelectedStrategies(prev => {
      if (prev.includes(value)) {
        return prev.filter(s => s !== value);
      }
      if (prev.length >= 4) return prev; // max 4
      return [...prev, value];
    });
  };

  const runCompare = async () => {
    if (selectedStrategies.length < 2) {
      setError('Select at least 2 strategies to compare');
      return;
    }
    setError('');
    setResults([]);
    setRunningCount(selectedStrategies.length);

    const newResults: CompareResult[] = [];

    for (let i = 0; i < selectedStrategies.length; i++) {
      const strategy = selectedStrategies[i];
      const label = strategyOptions.find(o => o.value === strategy)?.label || strategy;
      const color = COMPARE_COLORS[i % COMPARE_COLORS.length];

      try {
        const res = await fetchApi('/api/backtest', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pair, strategy, days, initialCapital: capital }),
        });

        newResults.push({
          strategy,
          label,
          color,
          equityCurve: res.equityCurve || [],
          metrics: res.metrics,
        });
      } catch (err: any) {
        newResults.push({
          strategy,
          label,
          color,
          equityCurve: [],
          metrics: {
            totalReturnPercent: 0,
            sharpeRatio: 0,
            maxDrawdown: 0,
            winRate: 0,
            totalTrades: 0,
            profitFactor: 0,
          },
        });
      }

      setRunningCount(prev => prev - 1);
    }

    setResults(newResults);
  };

  // Build multi-series data for the overlay chart
  const multiSeries = results
    .filter(r => r.equityCurve.length > 0)
    .map(r => ({
      name: r.label,
      data: r.equityCurve,
      color: r.color,
    }));

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
        <Link to="/backtest" style={{ color: 'var(--text2)', textDecoration: 'none', fontSize: 12 }}>
          &larr; Back to Backtest
        </Link>
        <h2 style={{ fontSize: 16, margin: 0 }}>Strategy Comparison</h2>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <h3>Compare Configuration</h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, marginTop: 12 }}>
          <div className="form-group">
            <label>Pair</label>
            <input value={pair} onChange={e => setPair(e.target.value)} />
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

        <div className="form-group" style={{ marginTop: 8 }}>
          <label>Select Strategies (2-4)</label>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
            {strategyOptions.map((opt, i) => {
              const isSelected = selectedStrategies.includes(opt.value);
              const colorIdx = selectedStrategies.indexOf(opt.value);
              const color = colorIdx >= 0 ? COMPARE_COLORS[colorIdx % COMPARE_COLORS.length] : undefined;

              return (
                <button
                  key={opt.value}
                  className="btn"
                  onClick={() => toggleStrategy(opt.value)}
                  style={{
                    background: isSelected ? 'var(--bg3)' : undefined,
                    borderColor: isSelected ? color : undefined,
                    color: isSelected ? color : 'var(--text2)',
                    fontWeight: isSelected ? 600 : 400,
                  }}
                >
                  {isSelected && (
                    <span style={{
                      display: 'inline-block',
                      width: 8,
                      height: 8,
                      borderRadius: '50%',
                      background: color,
                      marginRight: 6,
                    }} />
                  )}
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <button
          className="btn primary"
          onClick={runCompare}
          disabled={loading || selectedStrategies.length < 2}
          style={{ marginTop: 12 }}
        >
          {loading ? `Running... (${runningCount} remaining)` : 'Compare Strategies'}
        </button>
        {error && <div style={{ color: 'var(--red)', marginTop: 8 }}>{error}</div>}
      </div>

      {results.length > 0 && (
        <>
          {/* Overlay equity curves */}
          <div className="card" style={{ marginBottom: 16, padding: 0, overflow: 'hidden' }}>
            <div style={{ padding: '16px 16px 0' }}>
              <h3>Equity Curve Comparison</h3>
              <div style={{ display: 'flex', gap: 16, marginTop: 8, marginBottom: 8 }}>
                {results.filter(r => r.equityCurve.length > 0).map(r => (
                  <span key={r.strategy} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                    <span style={{
                      display: 'inline-block',
                      width: 12,
                      height: 3,
                      background: r.color,
                      borderRadius: 2,
                    }} />
                    {r.label}
                  </span>
                ))}
              </div>
            </div>
            {multiSeries.length > 0 ? (
              <EquityCurveChart
                data={[]}
                multiSeries={multiSeries}
                height={400}
              />
            ) : (
              <div className="empty" style={{ padding: 48 }}>No equity data to display</div>
            )}
          </div>

          {/* Metrics comparison table */}
          <div className="card">
            <h3>Metrics Comparison</h3>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Strategy</th>
                    <th>Return %</th>
                    <th>Sharpe</th>
                    <th>Max Drawdown</th>
                    <th>Win Rate</th>
                    <th>Trades</th>
                    <th>Profit Factor</th>
                  </tr>
                </thead>
                <tbody>
                  {results.map(r => (
                    <tr key={r.strategy}>
                      <td>
                        <span style={{
                          display: 'inline-block',
                          width: 8,
                          height: 8,
                          borderRadius: '50%',
                          background: r.color,
                          marginRight: 8,
                        }} />
                        {r.label}
                      </td>
                      <td className={r.metrics.totalReturnPercent >= 0 ? 'positive' : 'negative'}>
                        {r.metrics.totalReturnPercent >= 0 ? '+' : ''}{r.metrics.totalReturnPercent.toFixed(2)}%
                      </td>
                      <td>{r.metrics.sharpeRatio.toFixed(2)}</td>
                      <td className="negative">{r.metrics.maxDrawdown.toFixed(2)}%</td>
                      <td>{(r.metrics.winRate * 100).toFixed(1)}%</td>
                      <td>{r.metrics.totalTrades}</td>
                      <td>{r.metrics.profitFactor.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </>
  );
}
