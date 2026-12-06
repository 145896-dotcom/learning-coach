// 纯本地零外网依赖 QR Code SVG 生成器（ISO/IEC 18004 Byte Mode, ECC-L, Version 1–5，支持最长 106 字节 URL）

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(deg) {
  let poly = [1];
  for (let i = 0; i < deg; i += 1) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const res = new Uint8Array(ecLen);
  for (const byte of data) {
    const factor = byte ^ res[0];
    for (let i = 0; i < ecLen - 1; i += 1) res[i] = res[i + 1];
    res[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let i = 0; i < ecLen; i += 1) res[i] ^= gfMul(gen[i + 1], factor);
    }
  }
  return res;
}

const VERSIONS = [
  { v: 1, size: 21, dataBytes: 19, ecBytes: 7, align: [] },
  { v: 2, size: 25, dataBytes: 34, ecBytes: 10, align: [6, 18] },
  { v: 3, size: 29, dataBytes: 55, ecBytes: 15, align: [6, 22] },
  { v: 4, size: 33, dataBytes: 80, ecBytes: 20, align: [6, 26] },
  { v: 5, size: 37, dataBytes: 108, ecBytes: 26, align: [6, 30] },
];

// Format info for ECC Level L (01) + Mask 0 (000): 0b111011111000100
const FORMAT_L_M0 = 0x77c4;

export function encodeQrMatrix(text) {
  const bytes = new TextEncoder().encode(String(text || ''));
  const ver = VERSIONS.find((item) => bytes.length + 2 <= item.dataBytes);
  if (!ver) return null;

  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i -= 1) bits.push((val >> i) & 1);
  };
  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);

  const maxBits = ver.dataBytes * 8;
  for (let i = 0; i < 4 && bits.length < maxBits; i += 1) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const data = [];
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j += 1) b = (b << 1) | bits[i + j];
    data.push(b);
  }
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (data.length < ver.dataBytes) {
    data.push(padBytes[padIdx % 2]);
    padIdx += 1;
  }

  const ec = rsRemainder(data, ver.ecBytes);
  const codewords = [...data, ...ec];
  const n = ver.size;
  const mod = Array.from({ length: n }, () => new Uint8Array(n));
  const isFunc = Array.from({ length: n }, () => new Uint8Array(n));

  const setFunc = (r, c, val) => {
    if (r < 0 || r >= n || c < 0 || c >= n) return;
    mod[r][c] = val ? 1 : 0;
    isFunc[r][c] = 1;
  };

  const drawFinder = (top, left) => {
    for (let dr = -1; dr <= 7; dr += 1) {
      for (let dc = -1; dc <= 7; dc += 1) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || r >= n || c < 0 || c >= n) continue;
        const on = (dr >= 0 && dr <= 6 && (dc === 0 || dc === 6))
          || (dc >= 0 && dc <= 6 && (dr === 0 || dr === 6))
          || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4);
        setFunc(r, c, on ? 1 : 0);
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, n - 7);
  drawFinder(n - 7, 0);

  // Timing patterns
  for (let i = 8; i < n - 8; i += 1) {
    setFunc(6, i, i % 2 === 0 ? 1 : 0);
    setFunc(i, 6, i % 2 === 0 ? 1 : 0);
  }

  // Alignment patterns (V2-V5)
  for (const r0 of ver.align) {
    for (const c0 of ver.align) {
      if ((r0 === 6 && c0 === 6) || (r0 === 6 && c0 === n - 7) || (r0 === n - 7 && c0 === 6)) continue;
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFunc(r0 + dr, c0 + dc, dist === 0 || dist === 2 ? 1 : 0);
        }
      }
    }
  }

  // Reserve format info + dark module
  for (let i = 0; i <= 8; i += 1) {
    if (i !== 6) {
      setFunc(8, i, 0);
      setFunc(i, 8, 0);
    }
  }
  for (let i = n - 8; i < n; i += 1) {
    setFunc(8, i, 0);
    setFunc(i, 8, 0);
  }
  setFunc(n - 8, 8, 1);

  // Place data bits (zigzag) + mask 0: (r + c) % 2 === 0
  let bitIndex = 0;
  const totalBits = codewords.length * 8;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((n - 1 - right) >> 1) % 2 === 0;
    for (let step = 0; step < n; step += 1) {
      const r = upward ? n - 1 - step : step;
      for (let dx = 0; dx < 2; dx += 1) {
        const c = right - dx;
        if (isFunc[r][c]) continue;
        let bit = 0;
        if (bitIndex < totalBits) {
          bit = (codewords[bitIndex >> 3] >> (7 - (bitIndex & 7))) & 1;
          bitIndex += 1;
        }
        if ((r + c) % 2 === 0) bit ^= 1;
        mod[r][c] = bit;
      }
    }
  }

  // Write format info bits (bit 14 = MSB at index 0)
  for (let i = 0; i < 15; i += 1) {
    const bit = (FORMAT_L_M0 >> i) & 1;
    // Around top-left
    if (i < 6) mod[i][8] = bit;
    else if (i < 8) mod[i + 1][8] = bit;
    else mod[n - 15 + i][8] = bit;
    // Horizontal
    if (i < 8) mod[8][n - 1 - i] = bit;
    else if (i < 9) mod[8][15 - i] = bit;
    else mod[8][14 - i] = bit;
  }

  return mod;
}

export function qrSvgHtml(text, { size = 148, label = '局域网扫码访问二维码' } = {}) {
  const matrix = encodeQrMatrix(text);
  if (!matrix) return '';
  const n = matrix.length;
  const quiet = 3;
  const total = n + quiet * 2;
  const paths = [];
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      if (matrix[r][c]) paths.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${total} ${total}" role="img" aria-label="${label}" style="background:#fff;border-radius:8px;padding:4px;border:1px solid var(--border);display:block"><path fill="#111827" d="${paths.join('')}"/></svg>`;
}
