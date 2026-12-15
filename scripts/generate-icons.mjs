import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const COLORS = {
  fill: { r: 0x11, g: 0x11, b: 0x13 },
  border: { r: 0x27, g: 0x27, b: 0x2a },
  bar: { r: 0xf4, g: 0xf4, b: 0xf5 },
  recording: { r: 0xef, g: 0x44, b: 0x44 },
  black: { r: 0x00, g: 0x00, b: 0x00 },
};

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function setPixel(png, x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= png.width || y >= png.height) return;
  const idx = (png.width * y + x) << 2;
  png.data[idx] = r;
  png.data[idx + 1] = g;
  png.data[idx + 2] = b;
  png.data[idx + 3] = a;
}

function blendPixel(png, x, y, r, g, b, alpha) {
  if (x < 0 || y < 0 || x >= png.width || y >= png.height) return;
  const a = clamp01(alpha);
  if (a <= 0) return;
  const idx = (png.width * y + x) << 2;
  const dstR = png.data[idx];
  const dstG = png.data[idx + 1];
  const dstB = png.data[idx + 2];
  const dstA = png.data[idx + 3] / 255;

  const outA = a + dstA * (1 - a);
  if (outA <= 0) {
    png.data[idx + 3] = 0;
    return;
  }
  const outR = (r * a + dstR * dstA * (1 - a)) / outA;
  const outG = (g * a + dstG * dstA * (1 - a)) / outA;
  const outB = (b * a + dstB * dstA * (1 - a)) / outA;

  png.data[idx] = Math.round(outR);
  png.data[idx + 1] = Math.round(outG);
  png.data[idx + 2] = Math.round(outB);
  png.data[idx + 3] = Math.round(outA * 255);
}

/**
 * Signed distance to a rounded rectangle centered at (cx, cy) with half-extents (hx, hy)
 * and corner radius r. Negative inside, positive outside.
 */
function sdRoundedBox(px, py, cx, cy, hx, hy, r) {
  const dx = Math.abs(px - cx) - (hx - r);
  const dy = Math.abs(py - cy) - (hy - r);
  const ox = Math.max(dx, 0);
  const oy = Math.max(dy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(dx, dy), 0) - r;
}

/**
 * Pixel-aligned 16x16 icon for ultra-crisp tray rendering.
 */
function renderIcon16({ recording = false, template = false } = {}) {
  const size = 16;
  const png = new PNG({ width: size, height: size });

  // Outer squircle [0..15] with 3px rounded corners via SDF
  const cx = 7.5;
  const cy = 7.5;
  const hx = 7.5;
  const hy = 7.5;
  const cornerR = 3.0;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const d = sdRoundedBox(px, py, cx, cy, hx, hy, cornerR);
      const cov = clamp01(0.5 - d);
      if (cov <= 0) continue;

      if (template) {
        setPixel(png, x, y, 0, 0, 0, Math.round(cov * 255));
      } else {
        // 1px border ring where d in [-1.15, 0.5]
        const isInner = d < -1.05;
        const c = isInner ? COLORS.fill : COLORS.border;
        setPixel(png, x, y, c.r, c.g, c.b, Math.round(cov * 255));
      }
    }
  }

  // Pixel-aligned 3 equalizer bars (short, tall, medium)
  // Columns: x=3..4 (w=2), x=7..8 (w=2), x=11..12 (w=2)
  const bars = [
    { x0: 3, x1: 4, y0: 6, y1: 9 },
    { x0: 7, x1: 8, y0: 3, y1: 12 },
    { x0: 11, x1: 12, y0: 5, y1: 10 },
  ];

  for (const bar of bars) {
    for (let y = bar.y0; y <= bar.y1; y++) {
      for (let x = bar.x0; x <= bar.x1; x++) {
        if (template) {
          setPixel(png, x, y, 0, 0, 0, 0);
        } else {
          setPixel(png, x, y, COLORS.bar.r, COLORS.bar.g, COLORS.bar.b, 255);
        }
      }
    }
  }

  if (recording && !template) {
    // Crisp top-right recording dot with dark halo
    const dotCx = 12.5;
    const dotCy = 3.5;
    for (let y = 0; y < 8; y++) {
      for (let x = 8; x < 16; x++) {
        const dist = Math.hypot(x + 0.5 - dotCx, y + 0.5 - dotCy);
        if (dist <= 2.3) {
          const c = clamp01(2.3 - dist + 0.5);
          blendPixel(png, x, y, COLORS.recording.r, COLORS.recording.g, COLORS.recording.b, c);
        } else if (dist <= 3.3) {
          const c = clamp01(3.3 - dist + 0.5);
          blendPixel(png, x, y, COLORS.fill.r, COLORS.fill.g, COLORS.fill.b, c);
        }
      }
    }
  }

  return PNG.sync.write(png);
}

/**
 * High-precision antialiased icon for sizes >= 32 (32, 48, 256, 512).
 */
function renderIconHiRes(size, { padding = 0, recording = false, template = false } = {}) {
  const png = new PNG({ width: size, height: size });
  const cx = size / 2;
  const cy = size / 2;
  const half = size / 2 - padding;
  const cornerR = half * 0.42;
  const borderWidth = size <= 48 ? 1.25 : Math.max(2, Math.round(size / 64));

  // Draw squircle background + border
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const d = sdRoundedBox(px, py, cx, cy, half, half, cornerR);
      const outerCov = clamp01(0.5 - d);
      if (outerCov <= 0) continue;

      if (template) {
        setPixel(png, x, y, 0, 0, 0, Math.round(outerCov * 255));
      } else {
        const innerCov = clamp01(0.5 - (d + borderWidth));
        const r = Math.round(COLORS.border.r * (1 - innerCov) + COLORS.fill.r * innerCov);
        const g = Math.round(COLORS.border.g * (1 - innerCov) + COLORS.fill.g * innerCov);
        const b = Math.round(COLORS.border.b * (1 - innerCov) + COLORS.fill.b * innerCov);
        setPixel(png, x, y, r, g, b, Math.round(outerCov * 255));
      }
    }
  }

  // Draw 3 vertical equalizer bars (short - tall - medium) proportional to inner box
  const scale = (half * 2) / 16;
  const barWidth = Math.max(2, Math.round(2 * scale));
  const barGap = Math.max(2, Math.round(2 * scale));
  const totalBarsW = barWidth * 3 + barGap * 2;
  const startX = cx - totalBarsW / 2;

  const barDefs = [
    { x: startX, h: 4.5 * scale },
    { x: startX + barWidth + barGap, h: 9.5 * scale },
    { x: startX + (barWidth + barGap) * 2, h: 6.5 * scale },
  ];

  const capR = barWidth / 2;

  for (const bar of barDefs) {
    const bxCenter = bar.x + barWidth / 2;
    const hx = barWidth / 2;
    const hy = bar.h / 2;
    const xMin = Math.max(0, Math.floor(bxCenter - hx - 2));
    const xMax = Math.min(size - 1, Math.ceil(bxCenter + hx + 2));
    const yMin = Math.max(0, Math.floor(cy - hy - 2));
    const yMax = Math.min(size - 1, Math.ceil(cy + hy + 2));

    for (let y = yMin; y <= yMax; y++) {
      for (let x = xMin; x <= xMax; x++) {
        const d = sdRoundedBox(x + 0.5, y + 0.5, bxCenter, cy, hx, hy, capR);
        const cov = clamp01(0.5 - d);
        if (cov <= 0) continue;

        if (template) {
          const idx = (png.width * y + x) << 2;
          const existingA = png.data[idx + 3];
          png.data[idx + 3] = Math.round(existingA * (1 - cov));
        } else {
          blendPixel(png, x, y, COLORS.bar.r, COLORS.bar.g, COLORS.bar.b, cov);
        }
      }
    }
  }

  if (recording && !template) {
    const dotR = size * 0.14;
    const haloR = dotR + Math.max(1.75, size * 0.05);
    const dotCx = size - dotR - size * 0.05;
    const dotCy = dotR + size * 0.05;

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const dist = Math.hypot(x + 0.5 - dotCx, y + 0.5 - dotCy);
        if (dist <= haloR + 0.5) {
          const haloCov = clamp01(haloR + 0.5 - dist);
          blendPixel(png, x, y, COLORS.fill.r, COLORS.fill.g, COLORS.fill.b, haloCov);
        }
        if (dist <= dotR + 0.5) {
          const dotCov = clamp01(dotR + 0.5 - dist);
          blendPixel(png, x, y, COLORS.recording.r, COLORS.recording.g, COLORS.recording.b, dotCov);
        }
      }
    }
  }

  return PNG.sync.write(png);
}

/**
 * Packages PNG buffers into a valid Windows .ico container (ICONDIR + ICONDIRENTRY + PNG payloads).
 */
function buildIcoFromPngs(entries) {
  const headerSize = 6;
  const dirEntrySize = 16;
  const count = entries.length;
  const dirTotalSize = headerSize + dirEntrySize * count;
  const totalBytes = dirTotalSize + entries.reduce((sum, e) => sum + e.data.length, 0);
  const out = Buffer.alloc(totalBytes);

  // ICONDIR
  out.writeUInt16LE(0, 0); // reserved
  out.writeUInt16LE(1, 2); // type 1 = icon
  out.writeUInt16LE(count, 4); // image count

  let offset = dirTotalSize;
  for (let i = 0; i < count; i++) {
    const { size, data } = entries[i];
    const base = headerSize + i * dirEntrySize;
    out.writeUInt8(size >= 256 ? 0 : size, base + 0); // width (0 means 256)
    out.writeUInt8(size >= 256 ? 0 : size, base + 1); // height
    out.writeUInt8(0, base + 2); // colorCount
    out.writeUInt8(0, base + 3); // reserved
    out.writeUInt16LE(1, base + 4); // planes
    out.writeUInt16LE(32, base + 6); // bitCount
    out.writeUInt32LE(data.length, base + 8); // bytesInRes
    out.writeUInt32LE(offset, base + 12); // imageOffset

    data.copy(out, offset);
    offset += data.length;
  }

  return out;
}

function main() {
  const assetsDir = path.join(rootDir, 'assets');
  const buildDir = path.join(rootDir, 'build');
  fs.mkdirSync(assetsDir, { recursive: true });
  fs.mkdirSync(buildDir, { recursive: true });

  const icon16 = renderIcon16({ recording: false, template: false });
  const icon32 = renderIconHiRes(32, { padding: 0, recording: false, template: false });
  const icon48 = renderIconHiRes(48, { padding: 2, recording: false, template: false });
  const icon256 = renderIconHiRes(256, { padding: 14, recording: false, template: false });
  const icon512 = renderIconHiRes(512, { padding: 28, recording: false, template: false });

  const trayRecording = renderIconHiRes(32, { padding: 0, recording: true, template: false });
  const trayTemplate16 = renderIcon16({ recording: false, template: true });
  const trayTemplate32 = renderIconHiRes(32, { padding: 0, recording: false, template: true });

  fs.writeFileSync(path.join(assetsDir, 'tray-idle-16.png'), icon16);
  fs.writeFileSync(path.join(assetsDir, 'tray-idle.png'), icon32);
  fs.writeFileSync(path.join(assetsDir, 'tray-recording.png'), trayRecording);
  fs.writeFileSync(path.join(assetsDir, 'tray-Template.png'), trayTemplate16);
  fs.writeFileSync(path.join(assetsDir, 'tray-Template@2x.png'), trayTemplate32);

  fs.writeFileSync(path.join(buildDir, 'icon.png'), icon512);

  const icoBuffer = buildIcoFromPngs([
    { size: 16, data: icon16 },
    { size: 32, data: icon32 },
    { size: 48, data: icon48 },
    { size: 256, data: icon256 },
  ]);
  fs.writeFileSync(path.join(buildDir, 'icon.ico'), icoBuffer);

  console.log('Generated Centaur Voice icons in assets/ and build/ successfully.');
}

main();
