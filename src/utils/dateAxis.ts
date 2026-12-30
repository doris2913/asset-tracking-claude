// The real-date x axis shared by the dashboard charts: points sit at their
// actual dates, and month/year labels are picked to fit the axis width so they
// never overlap on a phone.
import { toFont } from 'chart.js/helpers';
import { fitMonthTicks, formatTick } from '@/utils/chartRange';

export function buildDateAxis(min: number, max: number) {
  // Chosen when the axis knows its pixel width (see afterBuildTicks).
  let stepMonths = 1;
  return {
    type: 'linear' as const,
    min,
    max,
    afterBuildTicks: (axis: any) => {
      const ctx = axis.ctx as CanvasRenderingContext2D | undefined;
      const font = toFont(axis.options?.ticks?.font);
      const measure = (label: string) => {
        if (!ctx) return label.length * font.size * 0.6;
        ctx.save();
        ctx.font = font.string;
        const w = ctx.measureText(label).width;
        ctx.restore();
        return w;
      };
      const fitted = fitMonthTicks(min, max, axis.width, measure);
      stepMonths = fitted.stepMonths;
      axis.ticks = fitted.ticks.map((value) => ({ value }));
    },
    ticks: {
      callback: function (value: any) {
        return formatTick(Number(value), stepMonths);
      },
      maxRotation: 0,
    },
    grid: {
      display: false,
    },
  };
}

/** Full date for a tooltip title, e.g. 2026年12月30日. */
export function tooltipDate(date: string | undefined, fallback: number, parse: (d: string) => Date): string {
  if (date) {
    return parse(date).toLocaleDateString('zh-TW', { year: 'numeric', month: 'long', day: 'numeric' });
  }
  return formatTick(fallback, 0);
}
