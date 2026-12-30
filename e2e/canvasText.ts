// Chart.js draws everything (tick labels, tooltips) on a <canvas>, so there is
// no DOM text to read. This script runs in the page before the app and records
// every fillText call per canvas, with where it landed on screen. A full-canvas
// clearRect starts a new frame, so the log always holds the latest drawing.

export interface DrawnText {
  text: string;
  left: number; // CSS pixels from the canvas's left edge
  right: number;
  top: number;
  bottom: number;
}

declare global {
  interface Window {
    __drawnText: (canvas: HTMLCanvasElement) => DrawnText[];
  }
}

export function installCanvasTextRecorder() {
  const frames = new WeakMap<HTMLCanvasElement, DrawnText[]>();
  const proto = CanvasRenderingContext2D.prototype;
  const origClear = proto.clearRect;
  const origFill = proto.fillText;

  proto.clearRect = function (x: number, y: number, w: number, h: number) {
    const canvas = this.canvas;
    const m = this.getTransform();
    // Chart.js clears the whole canvas at the start of every frame.
    if (w * m.a >= canvas.width - 1 && h * m.d >= canvas.height - 1) {
      frames.set(canvas, []);
    }
    return origClear.call(this, x, y, w, h);
  };

  proto.fillText = function (text: string, x: number, y: number, maxWidth?: number) {
    const canvas = this.canvas;
    const m = this.getTransform();
    const metrics = this.measureText(String(text));
    const width = metrics.width * Math.hypot(m.a, m.b);
    const ascent = (metrics.actualBoundingBoxAscent || 0) * Math.hypot(m.c, m.d);
    const descent = (metrics.actualBoundingBoxDescent || 0) * Math.hypot(m.c, m.d);
    const p = m.transformPoint(new DOMPoint(x, y));
    const align = this.textAlign;
    const rtl = this.direction === 'rtl';
    let left = p.x;
    if (align === 'center') left = p.x - width / 2;
    else if (align === 'right' || (align === 'end' && !rtl) || (align === 'start' && rtl)) left = p.x - width;
    // Device pixels → CSS pixels
    const scale = canvas.clientWidth > 0 ? canvas.width / canvas.clientWidth : 1;
    const list = frames.get(canvas) ?? [];
    list.push({
      text: String(text),
      left: left / scale,
      right: (left + width) / scale,
      top: (p.y - ascent) / scale,
      bottom: (p.y + descent) / scale,
    });
    frames.set(canvas, list);
    return maxWidth === undefined
      ? origFill.call(this, text, x, y)
      : origFill.call(this, text, x, y, maxWidth);
  };

  window.__drawnText = (canvas: HTMLCanvasElement) => [...(frames.get(canvas) ?? [])];
}
