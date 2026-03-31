import { useState, useEffect, useCallback } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useApi } from '../hooks/useApi';
import { useWebSocket } from '../hooks/useWebSocket';
import { CandlestickChart, type CandleData, type TradeMarker, type IndicatorOverlay } from '../components/CandlestickChart';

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

export function PairDetailPage() {
  const { pair } = useParams<{ pair: string }>();
  const { fetchApi, loading } = useApi();
  const { data: wsData } = useWebSocket();

  const [candles, setCandles] = useState<CandleData[]>([]);
  const [trades, setTrades] = useState<any[]>([]);
  const [indicators, setIndicators] = useState<IndicatorOverlay[]>([]);
  const [interval, setInterval] = useState('15m');
  const [error, setError] = useState('');

  const decodedPair = pair ? decodeURIComponent(pair) : '';

  const loadData = useCallback(async () => {
    if (!decodedPair) return;
    setError('');

    try {
      // Load candles
      const candleData = await fetchApi(`/api/candles/${encodeURIComponent(decodedPair)}/${interval}`);
      if (Array.isArray(candleData)) {
        setCandles(candleData.map((c: any) => ({
          time: c.timestamp || c.time,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
          volume: c.volume,
        })));
      }
    } catch (err: any) {
      setError(`Failed to load candles: ${err.message}`);
    }

    try {
      // Load trades for this pair
      const tradeData = await fetchApi(`/api/trades/${encodeURIComponent(decodedPair)}`);
      if (Array.isArray(tradeData)) {
        setTrades(tradeData);
      }
    } catch {
      // Trades may not be available yet, ignore
    }

    try {
      // Load indicators
      const indicatorData = await fetchApi(`/api/indicators/${encodeURIComponent(decodedPair)}/${interval}`);
      if (indicatorData && typeof indicatorData === 'object') {
        const overlays: IndicatorOverlay[] = [];

        // Process indicator data - server might return different formats
        for (const [name, values] of Object.entries(indicatorData)) {
          if (Array.isArray(values) && values.length > 0) {
            // Check if it's a band (has upper/lower properties)
            const first = values[0] as any;
            if (first && typeof first === 'object' && 'upper' in first && 'lower' in first) {
              overlays.push({
                name,
                type: 'band',
                data: values.map((v: any) => ({ time: v.timestamp || v.time, value: v.middle || v.value })),
                upperData: values.map((v: any) => ({ time: v.timestamp || v.time, value: v.upper })),
                lowerData: values.map((v: any) => ({ time: v.timestamp || v.time, value: v.lower })),
              });
            } else {
              overlays.push({
                name,
                type: 'line',
                data: values.map((v: any) => ({ time: v.timestamp || v.time, value: v.value || v })),
              });
            }
          }
        }

        setIndicators(overlays);
      }
    } catch {
      // Indicators may not be available, ignore
    }
  }, [decodedPair, interval, fetchApi]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Real-time price update from WebSocket
  const currentPrice = wsData?.prices?.[decodedPair];
  const signal = wsData?.signals?.[decodedPair];

  // Build trade markers for the chart
  const tradeMarkers: TradeMarker[] = trades
    .filter(t => t.timestamp || t.time)
    .map(t => ({
      time: t.timestamp || t.time,
      side: t.side as 'BUY' | 'SELL',
      price: t.price,
      label: `${t.side} $${fmt(t.price)}`,
    }));

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 16 }}>
        <Link to="/" style={{ color: 'var(--text2)', textDecoration: 'none', fontSize: 12 }}>
          &larr; Back
        </Link>
        <h2 style={{ fontSize: 18, color: 'var(--blue)', margin: 0 }}>{decodedPair}</h2>
        {currentPrice && (
          <span style={{ fontSize: 20, fontWeight: 700 }}>${Number(currentPrice).toFixed(2)}</span>
        )}
        {signal && (
          <span className={signal.signal === 'BUY' ? 'signal-buy' : signal.signal === 'SELL' ? 'signal-sell' : 'signal-hold'}>
            {signal.signal || 'WAIT'}
          </span>
        )}
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 4 }}>
          {['5m', '15m', '1h', '4h', '1d'].map(iv => (
            <button
              key={iv}
              className={`btn ${interval === iv ? 'primary' : ''}`}
              onClick={() => setInterval(iv)}
              style={{ padding: '4px 10px', fontSize: 11 }}
            >
              {iv}
            </button>
          ))}
        </div>
      </div>

      {error && <div style={{ color: 'var(--red)', marginBottom: 12 }}>{error}</div>}

      <div className="card" style={{ marginBottom: 16, padding: 0, overflow: 'hidden' }}>
        {candles.length > 0 ? (
          <CandlestickChart
            candles={candles}
            trades={tradeMarkers}
            indicators={indicators}
            height={500}
          />
        ) : (
          <div className="empty" style={{ padding: 48 }}>
            {loading ? 'Loading chart data...' : 'No candle data available for this pair'}
          </div>
        )}
      </div>

      <div className="card">
        <h3>Recent Trades - {decodedPair}</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Time</th>
                <th>Side</th>
                <th>Price</th>
                <th>Amount</th>
                <th>Value</th>
                <th>Strategy</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {trades.slice(0, 50).map((t: any, i: number) => (
                <tr key={i}>
                  <td>{timeAgo(t.timestamp)}</td>
                  <td className={t.side === 'BUY' ? 'signal-buy' : 'signal-sell'}>{t.side}</td>
                  <td>${fmt(t.price)}</td>
                  <td>{Number(t.amount || 0).toFixed(4)}</td>
                  <td>${fmt(t.valueUSD)}</td>
                  <td>{t.strategy}</td>
                  <td style={{
                    color: t.status === 'confirmed' ? 'var(--green)' : t.status === 'failed' ? 'var(--red)' : 'var(--yellow)',
                  }}>
                    {t.status}
                  </td>
                </tr>
              ))}
              {trades.length === 0 && (
                <tr><td colSpan={7} className="empty">No trades for this pair</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
