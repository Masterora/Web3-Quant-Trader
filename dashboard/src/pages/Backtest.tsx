import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi } from '../hooks/useApi';
import { EquityCurveChart } from '../components/EquityCurve';

type BacktestTab = 'backtest' | 'walkforward' | 'optimize';

export function BacktestPage() {
  const [activeTab, setActiveTab] = useState<BacktestTab>('backtest');

  return (
    <>
      <div style={{ display: 'flex', gap: 8, marginBottom: 16, alignItems: 'center' }}>
        <button
          className={`btn ${activeTab === 'backtest' ? 'primary' : ''}`}
          onClick={() => setActiveTab('backtest')}
        >
          Backtest
        </button>
        <button
          className={`btn ${activeTab === 'walkforward' ? 'primary' : ''}`}
          onClick={() => setActiveTab('walkforward')}
        >
          Walk-Forward
        </button>
        <button
          className={`btn ${activeTab === 'optimize' ? 'primary' : ''}`}
          onClick={() => setActiveTab('optimize')}
        >
          Optimize
        </button>
        <Link to="/backtest/compare" className="btn" style={{ textDecoration: 'none', marginLeft: 'auto' }}>
          Compare Strategies
        </Link>
      </div>

      {activeTab === 'backtest' && <BacktestSection />}
      {activeTab === 'walkforward' && <WalkForwardSection />}
      {activeTab === 'optimize' && <OptimizeSection />}
    </>
  );
}

// ---- Strategy select options (shared) ----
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

// ---- Metrics Summary Card Grid ----
function MetricsGrid({ metrics, trades }: { metrics: any; trades?: number }) {
  return (
    <div className="stats-grid">
      <div className="card">
        <h3>Total Return</h3>
        <div className={`value ${metrics.totalReturnPercent >= 0 ? 'positive' : 'negative'}`}>
          {metrics.totalReturnPercent >= 0 ? '+' : ''}{metrics.totalReturnPercent.toFixed(2)}%
        </div>
        <div className="sub">${metrics.totalReturn.toFixed(2)}</div>
      </div>
      <div className="card">
        <h3>Sharpe Ratio</h3>
        <div className="value">{metrics.sharpeRatio.toFixed(2)}</div>
        <div className="sub">Sortino: {metrics.sortinoRatio.toFixed(2)}</div>
      </div>
      <div className="card">
        <h3>Win Rate</h3>
        <div className="value">{(metrics.winRate * 100).toFixed(1)}%</div>
        <div className="sub">
          {trades !== undefined ? `${trades} trades` : `${metrics.totalTrades} trades`} | PF: {metrics.profitFactor.toFixed(2)}
        </div>
      </div>
      <div className="card">
        <h3>Max Drawdown</h3>
        <div className="value negative">{metrics.maxDrawdown.toFixed(2)}%</div>
        <div className="sub">Avg win: ${metrics.avgWin.toFixed(2)} / Avg loss: ${metrics.avgLoss.toFixed(2)}</div>
      </div>
    </div>
  );
}

// ============================================================
// Backtest Section (original)
// ============================================================
function BacktestSection() {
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
              {strategyOptions.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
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
          <MetricsGrid metrics={result.metrics} trades={result.trades} />
          <div className="card" style={{ marginTop: 16, padding: 0, overflow: 'hidden' }}>
            <div style={{ padding: '16px 16px 0' }}>
              <h3>Equity Curve</h3>
            </div>
            <EquityCurveChart data={result.equityCurve} height={250} />
          </div>
        </>
      )}
    </>
  );
}

// ============================================================
// Walk-Forward Section
// ============================================================
function WalkForwardSection() {
  const { fetchApi, loading } = useApi();
  const [pair, setPair] = useState('WETH/USDC');
  const [strategy, setStrategy] = useState('ma_crossover');
  const [trainDays, setTrainDays] = useState(60);
  const [testDays, setTestDays] = useState(20);
  const [stepDays, setStepDays] = useState(10);
  const [capital, setCapital] = useState(10000);
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState('');

  const runWalkForward = async () => {
    setError('');
    setResult(null);
    try {
      const res = await fetchApi('/api/walk-forward', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pair, strategy, trainDays, testDays, stepDays, initialCapital: capital }),
      });
      setResult(res);
    } catch (err: any) {
      setError(err.message || 'Walk-forward failed');
    }
  };

  return (
    <>
      <div className="card" style={{ marginBottom: 16 }}>
        <h3>Walk-Forward Analysis</h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, marginTop: 12 }}>
          <div className="form-group">
            <label>Pair</label>
            <input value={pair} onChange={e => setPair(e.target.value)} />
          </div>
          <div className="form-group">
            <label>Strategy</label>
            <select value={strategy} onChange={e => setStrategy(e.target.value)}>
              {strategyOptions.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
          <div className="form-group">
            <label>Initial Capital ($)</label>
            <input type="number" value={capital} onChange={e => setCapital(Number(e.target.value))} />
          </div>
          <div className="form-group">
            <label>Train Days</label>
            <input type="number" value={trainDays} onChange={e => setTrainDays(Number(e.target.value))} />
          </div>
          <div className="form-group">
            <label>Test Days</label>
            <input type="number" value={testDays} onChange={e => setTestDays(Number(e.target.value))} />
          </div>
          <div className="form-group">
            <label>Step Days</label>
            <input type="number" value={stepDays} onChange={e => setStepDays(Number(e.target.value))} />
          </div>
        </div>
        <button className="btn primary" onClick={runWalkForward} disabled={loading} style={{ marginTop: 8 }}>
          {loading ? 'Running...' : 'Run Walk-Forward'}
        </button>
        {error && <div style={{ color: 'var(--red)', marginTop: 8 }}>{error}</div>}
      </div>

      {result && (
        <>
          {/* Summary cards */}
          <div className="stats-grid">
            <div className="card">
              <h3>OOS Return</h3>
              <div className={`value ${result.aggregateOOSMetrics.totalReturnPercent >= 0 ? 'positive' : 'negative'}`}>
                {result.aggregateOOSMetrics.totalReturnPercent >= 0 ? '+' : ''}{result.aggregateOOSMetrics.totalReturnPercent.toFixed(2)}%
              </div>
            </div>
            <div className="card">
              <h3>Consistency</h3>
              <div className={`value ${result.consistencyRatio >= 0.5 ? 'positive' : 'negative'}`}>
                {(result.consistencyRatio * 100).toFixed(1)}%
              </div>
              <div className="sub">{result.windows.length} windows</div>
            </div>
            <div className="card">
              <h3>OOS Sharpe</h3>
              <div className="value">{result.aggregateOOSMetrics.sharpeRatio.toFixed(2)}</div>
            </div>
            <div className="card">
              <h3>OOS Max DD</h3>
              <div className="value negative">{result.aggregateOOSMetrics.maxDrawdown.toFixed(2)}%</div>
            </div>
          </div>

          {/* Stitched equity curve */}
          {result.stitchedEquityCurve && result.stitchedEquityCurve.length > 0 && (
            <div className="card" style={{ marginTop: 16, padding: 0, overflow: 'hidden' }}>
              <div style={{ padding: '16px 16px 0' }}>
                <h3>Stitched OOS Equity Curve</h3>
              </div>
              <EquityCurveChart data={result.stitchedEquityCurve} height={250} />
            </div>
          )}

          {/* Per-window table */}
          <div className="card" style={{ marginTop: 16 }}>
            <h3>Window Details</h3>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                <thead>
                  <tr>
                    <th style={thStyle}>#</th>
                    <th style={thStyle}>Train Period</th>
                    <th style={thStyle}>Test Period</th>
                    <th style={thStyle}>IS Return</th>
                    <th style={thStyle}>OOS Return</th>
                    <th style={thStyle}>IS Sharpe</th>
                    <th style={thStyle}>OOS Sharpe</th>
                    <th style={thStyle}>OOS Trades</th>
                  </tr>
                </thead>
                <tbody>
                  {result.windows.map((w: any) => (
                    <tr key={w.windowIndex}>
                      <td style={tdStyle}>{w.windowIndex}</td>
                      <td style={tdStyle}>{fmtDate(w.trainStart)} - {fmtDate(w.trainEnd)}</td>
                      <td style={tdStyle}>{fmtDate(w.testStart)} - {fmtDate(w.testEnd)}</td>
                      <td style={{ ...tdStyle, color: w.inSampleMetrics.totalReturnPercent >= 0 ? 'var(--green)' : 'var(--red)' }}>
                        {w.inSampleMetrics.totalReturnPercent.toFixed(2)}%
                      </td>
                      <td style={{ ...tdStyle, color: w.outOfSampleMetrics.totalReturnPercent >= 0 ? 'var(--green)' : 'var(--red)' }}>
                        {w.outOfSampleMetrics.totalReturnPercent.toFixed(2)}%
                      </td>
                      <td style={tdStyle}>{w.inSampleMetrics.sharpeRatio.toFixed(2)}</td>
                      <td style={tdStyle}>{w.outOfSampleMetrics.sharpeRatio.toFixed(2)}</td>
                      <td style={tdStyle}>{w.outOfSampleMetrics.totalTrades}</td>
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

// ============================================================
// Optimize Section
// ============================================================
function OptimizeSection() {
  const { fetchApi, loading } = useApi();
  const [pair, setPair] = useState('WETH/USDC');
  const [strategy, setStrategy] = useState('ma_crossover');
  const [days, setDays] = useState(30);
  const [capital, setCapital] = useState(10000);
  const [objective, setObjective] = useState<'sharpe' | 'totalReturn' | 'profitFactor'>('sharpe');
  const [paramsText, setParamsText] = useState('[\n  { "name": "fastPeriod", "values": [5, 10, 15, 20] },\n  { "name": "slowPeriod", "values": [30, 40, 50, 60] }\n]');
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState('');

  const runOptimize = async () => {
    setError('');
    setResult(null);
    let parameters;
    try {
      parameters = JSON.parse(paramsText);
    } catch {
      setError('Invalid JSON in parameters');
      return;
    }
    try {
      const res = await fetchApi('/api/optimize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pair, strategy, days, initialCapital: capital, parameters, objective }),
      });
      setResult(res);
    } catch (err: any) {
      setError(err.message || 'Optimization failed');
    }
  };

  return (
    <>
      <div className="card" style={{ marginBottom: 16 }}>
        <h3>Parameter Optimization</h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, marginTop: 12 }}>
          <div className="form-group">
            <label>Pair</label>
            <input value={pair} onChange={e => setPair(e.target.value)} />
          </div>
          <div className="form-group">
            <label>Strategy</label>
            <select value={strategy} onChange={e => setStrategy(e.target.value)}>
              {strategyOptions.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
          <div className="form-group">
            <label>Objective</label>
            <select value={objective} onChange={e => setObjective(e.target.value as any)}>
              <option value="sharpe">Sharpe Ratio</option>
              <option value="totalReturn">Total Return</option>
              <option value="profitFactor">Profit Factor</option>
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
        <div className="form-group" style={{ marginTop: 8 }}>
          <label>Parameters (JSON)</label>
          <textarea
            value={paramsText}
            onChange={e => setParamsText(e.target.value)}
            rows={5}
            style={{ width: '100%', fontFamily: 'monospace', fontSize: 12, background: 'var(--bg)', color: 'var(--text)', border: '1px solid var(--border)', borderRadius: 4, padding: 8 }}
          />
        </div>
        <button className="btn primary" onClick={runOptimize} disabled={loading} style={{ marginTop: 8 }}>
          {loading ? 'Optimizing...' : 'Run Optimization'}
        </button>
        {error && <div style={{ color: 'var(--red)', marginTop: 8 }}>{error}</div>}
      </div>

      {result && (
        <>
          {/* Best result summary */}
          <div className="stats-grid">
            <div className="card">
              <h3>Best {objective === 'sharpe' ? 'Sharpe' : objective === 'totalReturn' ? 'Return' : 'Profit Factor'}</h3>
              <div className="value positive">{result.bestScore.toFixed(4)}</div>
            </div>
            <div className="card">
              <h3>Best Parameters</h3>
              <div className="value" style={{ fontSize: 14 }}>
                {Object.entries(result.bestParams).map(([k, v]) => `${k}=${v}`).join(', ')}
              </div>
            </div>
            <div className="card">
              <h3>Combinations Tested</h3>
              <div className="value">{result.totalCombinations}</div>
            </div>
          </div>

          {/* Results table */}
          <div className="card" style={{ marginTop: 16 }}>
            <h3>All Results (sorted by {objective})</h3>
            <div style={{ overflowX: 'auto', maxHeight: 400, overflowY: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
                <thead>
                  <tr>
                    <th style={thStyle}>Rank</th>
                    <th style={thStyle}>Parameters</th>
                    <th style={thStyle}>Score</th>
                    <th style={thStyle}>Return %</th>
                    <th style={thStyle}>Sharpe</th>
                    <th style={thStyle}>Win Rate</th>
                    <th style={thStyle}>Max DD</th>
                    <th style={thStyle}>Trades</th>
                  </tr>
                </thead>
                <tbody>
                  {result.results.map((r: any, i: number) => (
                    <tr key={i} style={i === 0 ? { background: 'rgba(63,185,80,0.1)' } : undefined}>
                      <td style={tdStyle}>{i + 1}</td>
                      <td style={tdStyle}>
                        {Object.entries(r.params).map(([k, v]) => `${k}=${v}`).join(', ')}
                      </td>
                      <td style={tdStyle}>{r.score.toFixed(4)}</td>
                      <td style={{ ...tdStyle, color: r.metrics.totalReturnPercent >= 0 ? 'var(--green)' : 'var(--red)' }}>
                        {r.metrics.totalReturnPercent.toFixed(2)}%
                      </td>
                      <td style={tdStyle}>{r.metrics.sharpeRatio.toFixed(2)}</td>
                      <td style={tdStyle}>{(r.metrics.winRate * 100).toFixed(1)}%</td>
                      <td style={tdStyle}>{r.metrics.maxDrawdown.toFixed(2)}%</td>
                      <td style={tdStyle}>{r.metrics.totalTrades}</td>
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

// ---- Shared styles ----
const thStyle: React.CSSProperties = {
  padding: '8px 12px',
  borderBottom: '1px solid var(--border)',
  textAlign: 'left',
  fontSize: 10,
  textTransform: 'uppercase',
  letterSpacing: 1,
  color: 'var(--text2)',
  position: 'sticky',
  top: 0,
  background: 'var(--bg2)',
};

const tdStyle: React.CSSProperties = {
  padding: '8px 12px',
  borderBottom: '1px solid var(--border)',
};

function fmtDate(d: string | Date): string {
  const date = typeof d === 'string' ? new Date(d) : d;
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}
