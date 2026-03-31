import { useState, useEffect, useRef, useCallback } from 'react';

export interface DashboardData {
  running: boolean;
  mode: string;
  uptime: number;
  prices: Record<string, number>;
  signals: Record<string, any>;
  positions: any[];
  recentTrades: any[];
  snapshot: any;
  orders?: any[];
  notifications?: Array<{
    title: string;
    message: string;
    level: 'info' | 'warning' | 'error';
    timestamp: number;
  }>;
}

/**
 * React hook for WebSocket connection to the dashboard backend.
 * Handles both full state updates and granular typed events.
 */
export function useWebSocket() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [connected, setConnected] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);

  const connect = useCallback(() => {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}`);

    ws.onopen = () => setConnected(true);
    ws.onclose = () => {
      setConnected(false);
      setTimeout(connect, 3000);
    };
    ws.onerror = () => ws.close();
    ws.onmessage = (e) => {
      try {
        const msg = JSON.parse(e.data);
        handleMessage(msg);
      } catch { /* ignore parse errors */ }
    };

    wsRef.current = ws;
  }, []);

  const handleMessage = useCallback((msg: any) => {
    if (!msg || !msg.type) {
      // Legacy: messages without a type field but with data
      if (msg?.data) {
        setData(msg.data);
      }
      return;
    }

    switch (msg.type) {
      case 'full':
        // Full state replacement (initial connect + periodic broadcast)
        if (msg.data) {
          setData(msg.data);
        }
        break;

      case 'price':
        // Granular price update
        setData(prev => {
          if (!prev) return prev;
          return {
            ...prev,
            prices: {
              ...prev.prices,
              [msg.pair]: msg.price,
            },
          };
        });
        break;

      case 'trade':
        // Append new trade
        setData(prev => {
          if (!prev) return prev;
          return {
            ...prev,
            recentTrades: [msg.trade, ...prev.recentTrades].slice(0, 200),
          };
        });
        break;

      case 'signal':
        // Update signal for the pair
        setData(prev => {
          if (!prev) return prev;
          return {
            ...prev,
            signals: {
              ...prev.signals,
              [msg.signal.pair]: msg.signal,
            },
          };
        });
        break;

      case 'position':
        setData(prev => {
          if (!prev) return prev;
          let positions = [...prev.positions];
          if (msg.action === 'opened') {
            positions = [msg.position, ...positions];
          } else if (msg.action === 'closed') {
            positions = positions.filter(p => p.id !== msg.position.id);
          } else if (msg.action === 'updated') {
            positions = positions.map(p =>
              p.id === msg.position.id ? { ...p, ...msg.position } : p
            );
          }
          return { ...prev, positions };
        });
        break;

      case 'order':
        setData(prev => {
          if (!prev) return prev;
          const orders = [...(prev.orders || [])];
          const idx = orders.findIndex(o => o.orderId === msg.orderId);
          const orderEntry = { orderId: msg.orderId, status: msg.status, ...msg.details };
          if (idx >= 0) {
            orders[idx] = orderEntry;
          } else {
            orders.unshift(orderEntry);
          }
          return { ...prev, orders: orders.slice(0, 200) };
        });
        break;

      case 'notification':
        setData(prev => {
          if (!prev) return prev;
          const notification = {
            title: msg.title,
            message: msg.message,
            level: msg.level,
            timestamp: msg.timestamp,
          };
          const notifications = [notification, ...(prev.notifications || [])].slice(0, 100);
          return { ...prev, notifications };
        });
        break;

      case 'risk_alert':
        // Risk alerts can also be surfaced as notifications
        setData(prev => {
          if (!prev) return prev;
          const notification = {
            title: 'Risk Alert',
            message: msg.message,
            level: 'warning' as const,
            timestamp: msg.timestamp,
          };
          const notifications = [notification, ...(prev.notifications || [])].slice(0, 100);
          return { ...prev, notifications };
        });
        break;

      default:
        // Unknown event type - backwards compatibility: check for data field
        if (msg.data) {
          setData(msg.data);
        }
        break;
    }
  }, []);

  useEffect(() => {
    connect();
    return () => { wsRef.current?.close(); };
  }, [connect]);

  return { data, connected };
}
