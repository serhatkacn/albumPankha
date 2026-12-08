// AlbumLog simgelerini çizer: koyu zemin, neon yeşil plak, sarı etiket.
// Çalıştırma: node tools/make-icons.js   (web/icons/ içine yazar, ek paket gerekmez)
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const BG = [10, 10, 12], GREEN = [0, 255, 102], YELLOW = [255, 234, 0], DARK = [18, 18, 22];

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
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, pixel) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  const S = 4; // kenar yumuşatma için piksel başına 4x4 örnek
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const acc = [0, 0, 0];
      for (let sy = 0; sy < S; sy++) for (let sx = 0; sx < S; sx++) {
        const c = pixel((x + (sx + 0.5) / S) / size, (y + (sy + 0.5) / S) / size);
        acc[0] += c[0]; acc[1] += c[1]; acc[2] += c[2];
      }
      const o = y * (size * 3 + 1) + 1 + x * 3;
      raw[o] = acc[0] / (S * S); raw[o + 1] = acc[1] / (S * S); raw[o + 2] = acc[2] / (S * S);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

// scale: plak yarıçapı (maskable simgede daha küçük, kenarlar kırpılabilir)
function vinyl(scale) {
  return (u, v) => {
    const dx = u - 0.5, dy = v - 0.5, r = Math.sqrt(dx * dx + dy * dy) / scale;
    if (r > 0.5) return BG;
    if (r > 0.47) return GREEN;                       // dış çember
    if (r < 0.035) return BG;                         // delik
    if (r < 0.17) return YELLOW;                      // etiket
    if (r < 0.19) return GREEN;
    const groove = Math.abs(((r * 40) % 1) - 0.5) < 0.08 && r > 0.24 && r < 0.44;
    return groove ? [0, 120, 50] : DARK;              // plak oyukları
  };
}

const out = path.join(__dirname, '..', 'web', 'icons');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'icon-192.png'), png(192, vinyl(0.86)));
fs.writeFileSync(path.join(out, 'icon-512.png'), png(512, vinyl(0.86)));
fs.writeFileSync(path.join(out, 'icon-maskable-512.png'), png(512, vinyl(0.62)));
fs.writeFileSync(path.join(out, 'apple-touch-icon.png'), png(180, vinyl(0.8)));
fs.copyFileSync(path.join(out, 'apple-touch-icon.png'), path.join(out, '..', 'apple-touch-icon.png'));   // iPhone kök dizinde de arar
console.log('Simgeler yazıldı:', out);
