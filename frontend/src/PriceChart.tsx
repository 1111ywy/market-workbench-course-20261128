import { useEffect, useRef, useState } from 'react';
import {
  createChart, AreaSeries, CandlestickSeries, HistogramSeries, LineSeries,
  ColorType, LineStyle, type UTCTimestamp,
} from 'lightweight-charts';
import type { Point } from './api';
import { money } from './api';

export default function PriceChart({ points, candles, title, chartZone, intraday, movingAverages }: {
  points: Point[]; candles: boolean; title: string; chartZone?: string; intraday: boolean; movingAverages: boolean;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [readout, setReadout] = useState('');

  useEffect(() => {
    if (!container.current || !points.length) return;
    setReadout('');
    const timeFormat = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: chartZone || 'UTC' });
    const chart = createChart(container.current, {
      height: 312,
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: '#CEC8BB', fontSize: 12, attributionLogo: true },
      grid: { vertLines: { color: 'rgba(255,255,255,0.04)' }, horzLines: { color: 'rgba(255,255,255,0.06)' } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: .12, bottom: .24 } },
      timeScale: { borderVisible: false, timeVisible: intraday, secondsVisible: false,
        ...(intraday ? { tickMarkFormatter: (stamp: number) => timeFormat.format(stamp * 1000) } : {}) },
      localization: intraday ? { timeFormatter: (stamp: number) => timeFormat.format(stamp * 1000) } : {},
      crosshair: { vertLine: { color: 'rgba(206,200,187,.55)' }, horzLine: { color: 'rgba(206,200,187,.55)' } },
    });
    if (candles) {
      const series = chart.addSeries(CandlestickSeries, {
        upColor: '#CEC8BB', downColor: '#204A7E', borderUpColor: '#CEC8BB',
        borderDownColor: '#CEC8BB', wickUpColor: '#CEC8BB', wickDownColor: '#CEC8BB',
      });
      series.setData(points.map(p => ({ ...p, time: p.time as UTCTimestamp })));
    } else {
      const series = chart.addSeries(AreaSeries, {
        lineColor: '#CEC8BB', lineWidth: 2,
        topColor: 'rgba(32,74,126,.55)', bottomColor: 'rgba(32,74,126,0)',
        priceLineVisible: false,
      });
      series.setData(points.map(p => ({ time: p.time as UTCTimestamp, value: p.close })));
    }
    const volume = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' }, priceScaleId: 'volume', color: 'rgba(206,200,187,.18)', priceLineVisible: false, lastValueVisible: false,
    });
    volume.priceScale().applyOptions({ scaleMargins: { top: .84, bottom: 0 } });
    volume.setData(points.map(p => ({ time: p.time as UTCTimestamp, value: p.volume })));
    if (movingAverages) {
      for (const period of [5, 20]) {
        if (points.length < period) continue;
        const line = chart.addSeries(LineSeries, {
          color: '#CEC8BB', lineWidth: 1, lineStyle: period === 5 ? LineStyle.Solid : LineStyle.Dashed,
          priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
        });
        let total = 0;
        const values = [];
        for (let index = 0; index < points.length; index++) {
          total += points[index].close;
          if (index >= period) total -= points[index - period].close;
          if (index >= period - 1) values.push({ time: points[index].time as UTCTimestamp, value: total / period });
        }
        line.setData(values);
      }
    }
    const pointMap = new Map(points.map(p => [p.time, p]));
    chart.subscribeCrosshairMove(event => {
      const p = pointMap.get(Number(event.time));
      if (p) setReadout('开 ' + money(p.open) + '  高 ' + money(p.high) + '  低 ' + money(p.low) + '  收 ' + money(p.close));
    });
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [points, candles, chartZone, intraday, movingAverages]);

  return <figure className="chart-figure" aria-label={title}>
    <div className="chart-readout">{readout || '移动指针查看 OHLC · 拖动与滚轮缩放'}</div>
    <div ref={container} className="price-chart" />
    <figcaption>底部为成交量{movingAverages && ' · MA5 实线 / MA20 虚线，数据不足时隐藏'} · <a href="https://www.tradingview.com/" target="_blank" rel="noreferrer">TradingView Lightweight Charts</a></figcaption>
  </figure>;
}
