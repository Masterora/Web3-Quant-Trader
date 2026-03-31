import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useApi } from '../hooks/useApi';

export function StrategiesPage() {
  const { fetchApi } = useApi();
  const [strategies, setStrategies] = useState<{ available: string[]; active: string[] } | null>(null);
  const [config, setConfig] = useState<any>(null);

  useEffect(() => {
    fetchApi('/api/strategies').then(setStrategies).catch(() => {});
    fetchApi('/api/config').then(setConfig).catch(() => {});
  }, [fetchApi]);

  return (
    <>
      <div className="two-col">
        <div className="card">
          <h3>Available Strategies</h3>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Name</th><th>Status</th></tr></thead>
              <tbody>
                {strategies?.available.map(name => (
                  <tr key={name}>
                    <td style={{ color: 'var(--blue)' }}>{name}</td>
                    <td>
                      {strategies.active.includes(name)
                        ? <span className="positive">Active</span>
                        : <span style={{ color: 'var(--text2)' }}>Registered</span>
                      }
                    </td>
                  </tr>
                ))}
                {(!strategies || strategies.available.length === 0) && (
                  <tr><td colSpan={2} className="empty">Loading...</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <h3>Trading Pairs</h3>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Pair</th><th>Strategy</th><th>Network</th><th>DEX</th><th>Enabled</th></tr></thead>
              <tbody>
                {config?.tradingPairs?.map((p: any) => (
                  <tr key={p.name}>
                    <td><Link to={`/pair/${encodeURIComponent(p.name)}`} style={{ color: 'var(--blue)' }}>{p.name}</Link></td>
                    <td>{p.strategy}</td>
                    <td>{p.network}</td>
                    <td>{p.dex}</td>
                    <td className={p.enabled ? 'positive' : 'negative'}>{p.enabled ? 'Yes' : 'No'}</td>
                  </tr>
                ))}
                {(!config?.tradingPairs || config.tradingPairs.length === 0) && (
                  <tr><td colSpan={5} className="empty">Loading...</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {config?.riskManagement && (
        <div className="card">
          <h3>Risk Management Config</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 12, marginTop: 8 }}>
            {Object.entries(config.riskManagement).map(([key, val]) => (
              <div key={key} style={{ background: 'var(--bg3)', borderRadius: 6, padding: '8px 12px' }}>
                <div style={{ fontSize: 10, color: 'var(--text2)', textTransform: 'uppercase' }}>{key}</div>
                <div style={{ fontSize: 16, fontWeight: 600 }}>{String(val)}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
