import { Routes, Route, NavLink } from 'react-router-dom';
import { useWebSocket } from './hooks/useWebSocket';
import { OverviewPage } from './pages/Overview';
import { BacktestPage } from './pages/Backtest';
import { BacktestComparePage } from './pages/BacktestCompare';
import { StrategiesPage } from './pages/Strategies';
import { PairDetailPage } from './pages/PairDetail';

function formatUptime(ms: number): string {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return [h, m, sec].map(v => String(v).padStart(2, '0')).join(':');
}

export default function App() {
  const { data, connected } = useWebSocket();

  const mode = (data?.mode || 'paper').toUpperCase();

  return (
    <div>
      <div className="header">
        <h1>Web3 Quant Trader</h1>
        <div className="header-right">
          <span className="badge" style={{ color: 'var(--text2)' }}>
            {data?.uptime ? formatUptime(data.uptime) : '--:--:--'}
          </span>
          <span className={`badge ${mode === 'LIVE' ? 'live' : 'paper'}`}>{mode}</span>
          <span className={`badge ${connected && data?.running ? 'running' : ''}`}>
            {connected && data?.running ? 'Running' : connected ? 'Idle' : 'Disconnected'}
          </span>
        </div>
      </div>

      <nav className="nav">
        <NavLink to="/" end>
          Overview
        </NavLink>
        <NavLink to="/backtest">
          Backtest
        </NavLink>
        <NavLink to="/strategies">
          Strategies
        </NavLink>
      </nav>

      <div className="content">
        <Routes>
          <Route path="/" element={<OverviewPage data={data} />} />
          <Route path="/backtest" element={<BacktestPage />} />
          <Route path="/backtest/compare" element={<BacktestComparePage />} />
          <Route path="/strategies" element={<StrategiesPage />} />
          <Route path="/pair/:pair" element={<PairDetailPage />} />
        </Routes>
      </div>
    </div>
  );
}
