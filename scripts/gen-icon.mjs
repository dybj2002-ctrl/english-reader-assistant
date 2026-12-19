// 生成应用图标（无第三方依赖，纯 Node 手写 PNG 编码）
// 输出：desktop/src-tauri/icons/{icon.png(512),icon.ico(256 PNG-in-ICO),32x32.png,128x128.png}
//       + extension/public/icon/{16,32,48,128}.png
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}
function encodePng(width, height, rgba) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// 以 512 为设计基准，绘制圆角渐变底 + 白色翻开的书页 + 高亮下划线
function render(size) {
  const S = 512;
  const buf = Buffer.alloc(S * S * 4);
  const r = 104;
  const inRounded = (x, y, x0, y0, x1, y1, rad) => {
    const cx = Math.max(x0 + rad, Math.min(x, x1 - rad));
    const cy = Math.max(y0 + rad, Math.min(y, y1 - rad));
    return (x - cx) ** 2 + (y - cy) ** 2 <= rad * rad && x >= x0 && x <= x1 && y >= y0 && y <= y1;
  };
  const lerp = (a, b, t) => a + (b - a) * t;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = (y * S + x) * 4;
      let R = 0, G = 0, B = 0, A = 0;
      if (inRounded(x, y, 8, 8, S - 8, S - 8, r)) {
        const t = (x + y) / (2 * S);
        R = lerp(37, 109, t); G = lerp(99, 40, t); B = lerp(235, 217, t); A = 255;
        // 顶部柔光
        const glow = Math.max(0, 1 - Math.hypot(x - 150, y - 110) / 300);
        R += glow * 40; G += glow * 50; B += glow * 30;
        // 书页：左右两页
        const pageL = inRounded(x, y, 112, 150, 250, 372, 22);
        const pageR = inRounded(x, y, 262, 150, 400, 372, 22);
        if (pageL || pageR) { R = 255; G = 255; B = 255; }
        // 书脊阴影
        if (x >= 250 && x <= 262 && y >= 150 && y <= 372) { R = 226; G = 232; B = 245; }
        // 文字行（蓝紫短条）
        const lines = [190, 226, 262, 298, 334];
        for (const ly of lines) {
          if (inRounded(x, y, 136, ly, 222, ly + 12, 6) || inRounded(x, y, 290, ly, 376, ly + 12, 6)) {
            R = 79; G = 70; B = 229;
          }
        }
        // 最后一行高亮（橙黄色）
        if (inRounded(x, y, 136, 334, 196, 346, 6) || inRounded(x, y, 290, 334, 356, 346, 6)) {
          R = 251; G = 146; B = 60;
        }
      }
      buf[i] = Math.min(255, R); buf[i + 1] = Math.min(255, G); buf[i + 2] = Math.min(255, B); buf[i + 3] = A;
    }
  }
  if (size === S) return encodePng(S, S, buf);
  // 最近邻缩放（图标小尺寸足够清晰）
  const out = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const sx = Math.min(S - 1, Math.floor((x + 0.5) * S / size));
    const sy = Math.min(S - 1, Math.floor((y + 0.5) * S / size));
    buf.copy(out, (y * size + x) * 4, (sy * S + sx) * 4, (sy * S + sx) * 4 + 4);
  }
  return encodePng(size, size, out);
}

/** Wrap a PNG in a single-image ICO container (Vista+ PNG payload). */
function encodeIco(png, edge) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(1, 4); // image count

  const entry = Buffer.alloc(16);
  entry[0] = edge >= 256 ? 0 : edge; // 0 encodes 256 in ICO
  entry[1] = edge >= 256 ? 0 : edge;
  entry[2] = 0; // palette entries
  entry[3] = 0; // reserved
  entry.writeUInt16LE(1, 4); // color planes
  entry.writeUInt16LE(32, 6); // bits per pixel
  entry.writeUInt32LE(png.length, 8);
  entry.writeUInt32LE(header.length + entry.length, 12);
  return Buffer.concat([header, entry, png]);
}

function write(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
  console.log(`icon -> ${path} (${data.length} bytes)`);
}

const icoPng = render(256);
write(resolve(root, 'desktop/src-tauri/icons/icon.ico'), encodeIco(icoPng, 256));
write(resolve(root, 'desktop/src-tauri/icons/icon.png'), render(512));
write(resolve(root, 'desktop/src-tauri/icons/32x32.png'), render(32));
write(resolve(root, 'desktop/src-tauri/icons/128x128.png'), render(128));
for (const s of [16, 32, 48, 128]) write(resolve(root, `extension/public/icon/${s}.png`), render(s));