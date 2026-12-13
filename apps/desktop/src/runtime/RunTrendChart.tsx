import { useEffect, useRef } from 'react';
import * as echarts from 'echarts/core';
import { BarChart } from 'echarts/charts';
import {
  GraphicComponent,
  GridComponent,
  LegendComponent,
  TooltipComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { ECharts, EChartsOption } from 'echarts';

echarts.use([
  BarChart,
  GraphicComponent,
  GridComponent,
  LegendComponent,
  TooltipComponent,
  CanvasRenderer,
]);

export interface RunTrendPoint {
  label: string;
  success: number;
  failed: number;
}

interface RunTrendChartProps {
  data: RunTrendPoint[];
  successLabel: string;
  failedLabel: string;
  emptyText: string;
}

export function RunTrendChart({ data, successLabel, failedLabel, emptyText }: RunTrendChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<ECharts | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const chart = echarts.init(container);
    chartRef.current = chart;
    const resize = (): void => chart.resize();
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    window.addEventListener('resize', resize);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', resize);
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const total = data.reduce((sum, item) => sum + item.success + item.failed, 0);
    const option: EChartsOption = {
      animationDuration: 300,
      grid: { top: 30, right: 12, bottom: 24, left: 34 },
      tooltip: { trigger: 'axis' },
      legend: {
        top: 0,
        right: 0,
        icon: 'circle',
        itemWidth: 8,
        itemHeight: 8,
        textStyle: { color: '#64748b', fontSize: 11 },
        data: [successLabel, failedLabel],
      },
      xAxis: {
        type: 'category',
        data: data.map((item) => item.label),
        axisTick: { show: false },
        axisLine: { lineStyle: { color: '#e2e8f0' } },
        axisLabel: { color: '#94a3b8', fontSize: 10 },
      },
      yAxis: {
        type: 'value',
        minInterval: 1,
        splitLine: { lineStyle: { color: '#eef2f7' } },
        axisLabel: { color: '#94a3b8', fontSize: 10 },
      },
      series: [
        {
          name: successLabel,
          type: 'bar',
          stack: 'runs',
          barWidth: 18,
          data: data.map((item) => item.success),
          itemStyle: { color: '#0e5f54', borderRadius: [3, 3, 0, 0] },
        },
        {
          name: failedLabel,
          type: 'bar',
          stack: 'runs',
          barWidth: 18,
          data: data.map((item) => item.failed),
          itemStyle: { color: '#dc2626', borderRadius: [3, 3, 0, 0] },
        },
      ],
      graphic:
        total === 0
          ? [
              {
                type: 'text',
                left: 'center',
                top: 'middle',
                style: { text: emptyText, fill: '#94a3b8', fontSize: 12 },
              },
            ]
          : [],
    };
    chart.setOption(option, true);
  }, [data, successLabel, failedLabel, emptyText]);

  return <div ref={containerRef} className="home-chart-canvas" />;
}
