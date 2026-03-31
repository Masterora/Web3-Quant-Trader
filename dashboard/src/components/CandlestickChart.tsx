import { useEffect, useRef } from 'react';
import {
  createChart,
  type IChartApi,
  type ISeriesApi,
  type CandlestickData,
  type SeriesMarker,
  type Time,
  ColorType,
  CrosshairMode,
  LineStyle,
} from 'lightweight-charts';

export interface CandleData {
  time: number | string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export interface TradeMarker {
  time: number | string;
  side: 'BUY' | 'SELL';
  price: number;
  label?: string;
}

export interface IndicatorOverlay {
  name: string;
  type: 'line' | 'band';
  color?: string;
  data: Array<{ time: number | string; value: number }>;
  // For band type (e.g., Bollinger Bands)
  upperData?: Array<{ time: number | string; value: number }>;
  lowerData?: Array<{ time: number | string; value: number }>;
}

interface CandlestickChartProps {
  candles: CandleData[];
  trades?: TradeMarker[];
  indicators?: IndicatorOverlay[];
  height?: number;
}

function toChartTime(t: number | string): Time {
  if (typeof t === 'number') {
    // Assume epoch milliseconds -> convert to seconds for lightweight-charts
    return Math.floor(t / 1000) as Time;
  }
  return t as Time;
}

const INDICATOR_COLORS = [
  '#58a6ff', // blue
  '#bc8cff', // purple
  '#39d2c0', // cyan
  '#d29922', // yellow
  '#f778ba', // pink
  '#ff7b72', // coral
];

export function CandlestickChart({ candles, trades, indicators, height = 400 }: CandlestickChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);

  // Create chart on mount
  useEffect(() => {
    if (!containerRef.current) return;

    const chart = createChart(containerRef.current, {
      layout: {
        background: { type: ColorType.Solid, color: '#161b22' },
        textColor: '#8b949e',
      },
      grid: {
        vertLines: { color: 'rgba(48, 54, 61, 0.5)' },
        horzLines: { color: 'rgba(48, 54, 61, 0.5)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: 'rgba(88, 166, 255, 0.4)', style: LineStyle.Dashed, width: 1, labelBackgroundColor: '#21262d' },
        horzLine: { color: 'rgba(88, 166, 255, 0.4)', style: LineStyle.Dashed, width: 1, labelBackgroundColor: '#21262d' },
      },
      width: containerRef.current.clientWidth,
      height,
      timeScale: {
        borderColor: '#30363d',
        timeVisible: true,
        secondsVisible: false,
      },
      rightPriceScale: {
        borderColor: '#30363d',
      },
    });

    const candleSeries = chart.addCandlestickSeries({
      upColor: '#3fb950',
      downColor: '#f85149',
      borderUpColor: '#3fb950',
      borderDownColor: '#f85149',
      wickUpColor: '#3fb950',
      wickDownColor: '#f85149',
    });

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;

    // Responsive resize
    const handleResize = () => {
      if (containerRef.current) {
        chart.applyOptions({ width: containerRef.current.clientWidth });
      }
    };

    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(containerRef.current);

    return () => {
      resizeObserver.disconnect();
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
    };
  }, [height]);

  // Update candle data
  useEffect(() => {
    if (!candleSeriesRef.current || candles.length === 0) return;

    const chartData: CandlestickData[] = candles.map(c => ({
      time: toChartTime(c.time),
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    }));

    candleSeriesRef.current.setData(chartData);

    // Add trade markers
    if (trades && trades.length > 0) {
      const markers: SeriesMarker<Time>[] = trades
        .map(t => ({
          time: toChartTime(t.time),
          position: t.side === 'BUY' ? 'belowBar' as const : 'aboveBar' as const,
          color: t.side === 'BUY' ? '#3fb950' : '#f85149',
          shape: t.side === 'BUY' ? 'arrowUp' as const : 'arrowDown' as const,
          text: t.label || t.side,
        }))
        .sort((a, b) => (a.time as number) - (b.time as number));

      candleSeriesRef.current.setMarkers(markers);
    }

    // Fit content
    chartRef.current?.timeScale().fitContent();
  }, [candles, trades]);

  // Update indicator overlays
  useEffect(() => {
    if (!chartRef.current || !indicators || indicators.length === 0) return;

    const chart = chartRef.current;
    const seriesRefs: ISeriesApi<'Line'>[] = [];

    indicators.forEach((ind, i) => {
      const color = ind.color || INDICATOR_COLORS[i % INDICATOR_COLORS.length];

      if (ind.type === 'line' && ind.data.length > 0) {
        const lineSeries = chart.addLineSeries({
          color,
          lineWidth: 1,
          title: ind.name,
          priceLineVisible: false,
        });
        lineSeries.setData(
          ind.data.map(d => ({ time: toChartTime(d.time), value: d.value }))
        );
        seriesRefs.push(lineSeries);
      } else if (ind.type === 'band') {
        // Upper band
        if (ind.upperData && ind.upperData.length > 0) {
          const upperSeries = chart.addLineSeries({
            color,
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            title: `${ind.name} Upper`,
            priceLineVisible: false,
          });
          upperSeries.setData(
            ind.upperData.map(d => ({ time: toChartTime(d.time), value: d.value }))
          );
          seriesRefs.push(upperSeries);
        }

        // Middle line
        if (ind.data.length > 0) {
          const midSeries = chart.addLineSeries({
            color,
            lineWidth: 1,
            title: ind.name,
            priceLineVisible: false,
          });
          midSeries.setData(
            ind.data.map(d => ({ time: toChartTime(d.time), value: d.value }))
          );
          seriesRefs.push(midSeries);
        }

        // Lower band
        if (ind.lowerData && ind.lowerData.length > 0) {
          const lowerSeries = chart.addLineSeries({
            color,
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            title: `${ind.name} Lower`,
            priceLineVisible: false,
          });
          lowerSeries.setData(
            ind.lowerData.map(d => ({ time: toChartTime(d.time), value: d.value }))
          );
          seriesRefs.push(lowerSeries);
        }
      }
    });

    return () => {
      for (const s of seriesRefs) {
        try { chart.removeSeries(s); } catch { /* already removed */ }
      }
    };
  }, [indicators]);

  return (
    <div
      ref={containerRef}
      style={{
        width: '100%',
        height,
        borderRadius: 6,
        overflow: 'hidden',
      }}
    />
  );
}
