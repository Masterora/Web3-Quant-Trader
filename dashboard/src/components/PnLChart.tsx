import { useEffect, useRef } from 'react';
import {
  createChart,
  type IChartApi,
  type Time,
  ColorType,
  CrosshairMode,
  LineStyle,
} from 'lightweight-charts';

export interface PnLPoint {
  timestamp: number;
  value: number;
}

interface PnLChartProps {
  data: PnLPoint[];
  height?: number;
}

function toChartTime(ts: number): Time {
  return Math.floor(ts / 1000) as Time;
}

export function PnLChart({ data, height = 250 }: PnLChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);

  useEffect(() => {
    if (!containerRef.current || data.length === 0) return;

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

    chartRef.current = chart;

    // Use area chart (baseline series) for P&L visualization
    const baselineSeries = chart.addBaselineSeries({
      baseValue: { type: 'price', price: 0 },
      topLineColor: '#3fb950',
      topFillColor1: 'rgba(63, 185, 80, 0.28)',
      topFillColor2: 'rgba(63, 185, 80, 0.05)',
      bottomLineColor: '#f85149',
      bottomFillColor1: 'rgba(248, 81, 73, 0.05)',
      bottomFillColor2: 'rgba(248, 81, 73, 0.28)',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: true,
    });

    baselineSeries.setData(
      data.map(d => ({ time: toChartTime(d.timestamp), value: d.value }))
    );

    // Zero line
    baselineSeries.createPriceLine({
      price: 0,
      color: 'rgba(139, 148, 158, 0.5)',
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      axisLabelVisible: false,
      title: '',
    });

    chart.timeScale().fitContent();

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
    };
  }, [data, height]);

  if (!data || data.length === 0) {
    return <div className="empty">No P&L data available</div>;
  }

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
