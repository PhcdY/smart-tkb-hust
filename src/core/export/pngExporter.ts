import type { RankedSchedule } from '../types';
import { formatMinutes } from '../parser/weekTimeParser';

export interface PngExportOptions {
  theme: 'light' | 'dark' | 'custom';
  ratio: '16:9' | '9:16';
  showRoom: boolean;
  showWeeks: boolean;
  showClassId: boolean;
  customBgDataUrl?: string | null;
  title?: string;
  brandColor?: string;
  lunchWindow?: [number, number];
}

const LIGHT_COLORS = ['#2563eb', '#0f766e', '#9333ea', '#c2410c', '#be123c', '#4338ca', '#0369a1', '#15803d'];
const DARK_COLORS = ['#60a5fa', '#2dd4bf', '#c084fc', '#fb923c', '#fb7185', '#818cf8', '#38bdf8', '#4ade80'];

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(candidate).width > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines;
}

export async function exportScheduleToPng(schedule: RankedSchedule, options: PngExportOptions): Promise<void> {
  const isDark = options.theme === 'dark';
  const width = options.ratio === '16:9' ? 1600 : 1080;
  const height = options.ratio === '16:9' ? 960 : 1920;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Không thể khởi tạo canvas.');

  const bg = isDark ? '#0f1216' : '#f6f7f9';
  const cardBg = isDark ? '#171b22' : '#ffffff';
  const textMain = isDark ? '#e8edf4' : '#14181f';
  const textMuted = isDark ? '#96a0ae' : '#5f6875';
  const borderCol = isDark ? '#262d38' : '#dde2e8';
  const palette = isDark ? DARK_COLORS : LIGHT_COLORS;

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  if (options.brandColor) {
    ctx.fillStyle = options.brandColor;
    ctx.fillRect(0, 0, width, 6);
  }

  if (options.theme === 'custom' && options.customBgDataUrl) {
    const img = new Image();
    img.src = options.customBgDataUrl;
    await img.decode();
    // Cover fit
    const scale = Math.max(width / img.width, height / img.height);
    const dw = img.width * scale;
    const dh = img.height * scale;
    ctx.drawImage(img, (width - dw) / 2, (height - dh) / 2, dw, dh);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.fillRect(0, 0, width, height);
  }

  const padX = options.ratio === '16:9' ? 48 : 36;
  const headerH = options.ratio === '16:9' ? 88 : 140;
  const tableTop = headerH;
  const tableLeft = padX;
  const tableW = width - padX * 2;
  const tableH = height - headerH - 48;

  // Title
  ctx.fillStyle = textMain;
  ctx.font = `700 ${options.ratio === '16:9' ? 28 : 38}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(options.title || 'Thời khóa biểu', tableLeft, headerH / 2 - 6);

  ctx.fillStyle = textMuted;
  ctx.font = `500 ${options.ratio === '16:9' ? 16 : 20}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  ctx.fillText(
    `${schedule.metrics.totalCredits} tín chỉ · ${schedule.metrics.days} ngày/tuần · ${schedule.metrics.allClassIds.length} mã lớp`,
    tableLeft,
    headerH / 2 + 22
  );

  // Table card
  ctx.fillStyle = options.theme === 'custom' ? 'rgba(255,255,255,0.88)' : cardBg;
  ctx.beginPath();
  ctx.roundRect(tableLeft, tableTop, tableW, tableH, 16);
  ctx.fill();
  ctx.strokeStyle = borderCol;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  const timeColW = options.ratio === '16:9' ? 78 : 74;
  const dayHeaderH = 48;
  const gridLeft = tableLeft + timeColW;
  const gridTop = tableTop + dayHeaderH;
  const gridW = tableW - timeColW;
  const gridH = tableH - dayHeaderH;
  const colW = gridW / 6;

  // Determine time bounds
  const hasEvening = schedule.metrics.latestEndMin > 1080;
  const minMin = 390; // 06:30
  const maxMin = hasEvening ? 1260 : 1080; // 21:00 or 18:00
  const spanMin = maxMin - minMin;
  const toY = (m: number) => gridTop + ((m - minMin) / spanMin) * gridH;

  // Day headers
  ctx.font = `600 ${options.ratio === '16:9' ? 16 : 18}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let d = 2; d <= 7; d++) {
    const cx = gridLeft + (d - 2) * colW + colW / 2;
    ctx.fillStyle = textMuted;
    ctx.fillText(`Thứ ${d}`, cx, tableTop + dayHeaderH / 2);
    ctx.strokeStyle = borderCol;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(gridLeft + (d - 2) * colW, tableTop);
    ctx.lineTo(gridLeft + (d - 2) * colW, tableTop + tableH);
    ctx.stroke();
  }

  // Header divider
  ctx.beginPath();
  ctx.moveTo(tableLeft, gridTop);
  ctx.lineTo(tableLeft + tableW, gridTop);
  ctx.stroke();

  // Hour lines & labels
  ctx.font = `500 13px ui-monospace, Menlo, monospace`;
  ctx.textAlign = 'right';
  for (let h = 7; h <= Math.floor(maxMin / 60); h++) {
    const y = toY(h * 60);
    ctx.strokeStyle = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)';
    ctx.beginPath();
    ctx.moveTo(gridLeft, y);
    ctx.lineTo(tableLeft + tableW, y);
    ctx.stroke();
    ctx.fillStyle = textMuted;
    ctx.fillText(`${String(h).padStart(2, '0')}:00`, gridLeft - 10, y);
  }

  // Lunch band
  const [lunchStart, lunchEnd] = options.lunchWindow ?? [705, 750];
  const lTop = toY(lunchStart);
  const lBot = toY(lunchEnd);
  ctx.fillStyle = isDark ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.03)';
  ctx.fillRect(gridLeft, lTop, gridW, lBot - lTop);

  // Course color map
  const courseColorMap = new Map<string, string>();
  let ci = 0;
  for (const u of schedule.units) {
    if (!courseColorMap.has(u.courseCode)) {
      courseColorMap.set(u.courseCode, palette[ci % palette.length]);
      ci++;
    }
  }

  // Draw blocks
  for (const u of schedule.units) {
    const col = courseColorMap.get(u.courseCode) || palette[0];
    for (const s of u.sessions) {
      if (s.day < 2 || s.day > 7) continue;
      const x = gridLeft + (s.day - 2) * colW + 6;
      const y = toY(s.startMin) + 2;
      const w = colW - 12;
      const h = Math.max(48, toY(s.endMin) - toY(s.startMin) - 4);

      ctx.save();
      ctx.fillStyle = isDark ? '#1e242e' : '#f9fafb';
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 8);
      ctx.fill();
      ctx.strokeStyle = borderCol;
      ctx.lineWidth = 1;
      ctx.stroke();

      // Left accent bar
      ctx.fillStyle = col;
      ctx.fillRect(x, y + 1, 5, h - 2);

      // Clip text
      ctx.beginPath();
      ctx.rect(x + 10, y + 6, w - 16, h - 12);
      ctx.clip();

      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      let curY = y + 8;

      ctx.fillStyle = textMain;
      ctx.font = `700 ${options.ratio === '16:9' ? 14 : 15}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      const titleLines = wrapLines(ctx, `${u.courseCode} · ${u.courseName}`, w - 18).slice(0, 2);
      for (const ln of titleLines) {
        ctx.fillText(ln, x + 11, curY);
        curY += 18;
      }

      ctx.fillStyle = textMuted;
      ctx.font = `500 12.5px ui-monospace, Menlo, monospace`;
      const timeStr = `${formatMinutes(s.startMin)}–${formatMinutes(s.endMin)}`;
      ctx.fillText(options.showRoom && s.room ? `${timeStr} · ${s.room}` : timeStr, x + 11, curY + 2);
      curY += 17;

      if (options.showClassId) {
        ctx.fillText(`${u.primaryClassId} · ${s.sessionType}`, x + 11, curY + 2);
        curY += 16;
      }
      if (options.showWeeks && s.weeksLabel) {
        ctx.fillText(`Tuần: ${s.weeksLabel}`, x + 11, curY + 2);
      }

      ctx.restore();
    }
  }

  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Không tạo được ảnh PNG.'))), 'image/png')
  );
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `thoi-khoa-bieu-${options.ratio.replace(':', 'x')}.png`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
