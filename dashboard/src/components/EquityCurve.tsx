import { useEffect, useRef } from 'react';
import {
  createChart,
  type IChartApi,
  type Time,
  ColorType,
  CrosshairMode,
  LineStyle,
} from 'lightweight-charts';

export interface EquityPoint {
  timestamp: number;
  value: number;
}

interface EquityCurveChartProps {
  data: EquityPoint[];
  height?: number;
  /** Override line color (used in BacktestCompare for multi-strategy overlay) */
  color?: string;
  /** If provided, shows multiple equity curves with different colors */
  multiSeries?: Array<{
    name: string;
    data: EquityPoint[];
    color: string;
  }>;
}

function toChartTime(ts: number): Time {
  return Math.floor(ts / 1000) as Time;
}

export function EquityCurveChart({ data, height = 300, color, multiSeries }: EquityCurveChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);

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

    chartRef.current = chart;

    if (multiSeries && multiSeries.length > 0) {
      // Multi-strategy overlay mode
      for (const series of multiSeries) {
        if (series.data.length === 0) continue;
        const lineSeries = chart.addLineSeries({
          color: series.color,
          lineWidth: 2,
          title: series.name,
          priceLineVisible: false,
        });
        lineSeries.setData(
          series.data.map(d => ({ time: toChartTime(d.timestamp), value: d.value }))
        );
      }
    } else if (data.length > 0) {
      // Single equity curve: color based on performance vs initial value
      const initialValue = data[0].value;
      const finalValue = data[data.length - 1].value;
      const lineColor = color || (finalValue >= initialValue ? '#3fb950' : '#f85149');

      const lineSeries = chart.addLineSeries({
        color: lineColor,
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: true,
      });

      lineSeries.setData(
        data.map(d => ({ time: toChartTime(d.timestamp), value: d.value }))
      );

      // Add baseline line at initial value
      lineSeries.createPriceLine({
        price: initialValue,
        color: 'rgba(139, 148, 158, 0.5)',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: 'Initial',
      });
    }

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
  }, [data, height, color, multiSeries]);

  if (!multiSeries && (!data || data.length === 0)) {
    return <div className="empty">No equity data available</div>;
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
