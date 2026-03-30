import { useState } from 'react';
import { useWebSocket } from './hooks/useWebSocket';
import { OverviewPage } from './pages/Overview';
import { BacktestPage } from './pages/Backtest';
import { StrategiesPage } from './pages/Strategies';

type Page = 'overview' | 'backtest' | 'strategies';

function formatUptime(ms: number): string {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return [h, m, sec].map(v => String(v).padStart(2, '0')).join(':');
}

export default function App() {
  const { data, connected } = useWebSocket();
  const [page, setPage] = useState<Page>('overview');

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

      <div className="nav">
        <button className={page === 'overview' ? 'active' : ''} onClick={() => setPage('overview')}>
          Overview
        </button>
        <button className={page === 'backtest' ? 'active' : ''} onClick={() => setPage('backtest')}>
          Backtest
        </button>
        <button className={page === 'strategies' ? 'active' : ''} onClick={() => setPage('strategies')}>
          Strategies
        </button>
      </div>

      <div className="content">
        {page === 'overview' && <OverviewPage data={data} />}
        {page === 'backtest' && <BacktestPage />}
        {page === 'strategies' && <StrategiesPage />}
      </div>
    </div>
  );
}
