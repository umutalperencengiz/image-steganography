/* Browser ports of the four reference embeddings, plus the live demos.

   The bit layout is deliberately identical to stego.py: an 8-byte "STG1"
   header (magic + big-endian length) followed by the payload, MSB first.
   Every demo embeds and extracts in the same page, so the round-trip shown
   here is the actual algorithm, not an animation. */
(() => {
  "use strict";

  // ------------------------------------------------------------------ constants
  const SAMPLE = "assets/cover_demo.jpg";
  const MAGIC = [0x53, 0x54, 0x47, 0x31];
  const HEADER = 8;
  const PVD_RANGES = [[0, 7, 3], [8, 15, 3], [16, 31, 4], [32, 63, 5], [64, 127, 6], [128, 255, 7]];
  const DCT_POSITIONS = [[4, 1], [3, 2], [2, 3]];

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();

  // ------------------------------------------------------------------- payload
  function payloadStream(payload) {
    const out = new Uint8Array(HEADER + payload.length);
    out.set(MAGIC, 0);
    out[4] = (payload.length >>> 24) & 0xff;
    out[5] = (payload.length >>> 16) & 0xff;
    out[6] = (payload.length >>> 8) & 0xff;
    out[7] = payload.length & 0xff;
    out.set(payload, HEADER);
    return out;
  }

  function bytesFromBits(bits, offset, count) {
    const out = new Uint8Array(count);
    for (let i = 0; i < count * 8; i++) {
      out[i >> 3] = (out[i >> 3] << 1) | (bits[offset + i] || 0);
    }
    return out;
  }

  function parseStream(bits) {
    if (bits.length < HEADER * 8) throw new Error("stream too short for a header");
    const head = bytesFromBits(bits, 0, HEADER);
    if (head[0] !== MAGIC[0] || head[1] !== MAGIC[1] || head[2] !== MAGIC[2] || head[3] !== MAGIC[3]) {
      throw new Error("no STG1 header found");
    }
    const length = ((head[4] << 24) | (head[5] << 16) | (head[6] << 8) | head[7]) >>> 0;
    if (bits.length < (HEADER + length) * 8) throw new Error("payload incomplete");
    return bytesFromBits(bits, HEADER * 8, length);
  }

  function readPayload(raw) {
    if (raw.length < HEADER) throw new Error("no STG1 header found");
    for (let i = 0; i < 4; i++) if (raw[i] !== MAGIC[i]) throw new Error("no STG1 header found");
    const length = ((raw[4] << 24) | (raw[5] << 16) | (raw[6] << 8) | raw[7]) >>> 0;
    if (raw.length < HEADER + length) throw new Error("payload incomplete");
    return raw.slice(HEADER, HEADER + length);
  }

  function sameBytes(a, b) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  function bitErrorRate(recovered, payload) {
    if (sameBytes(recovered, payload)) return 0;
    const length = Math.max(recovered.length, payload.length, 1);
    let errors = 0;
    for (let i = 0; i < length; i++) {
      let z = (recovered[i] || 0) ^ (payload[i] || 0);
      while (z) { errors += z & 1; z >>>= 1; }
    }
    return errors / (8 * length);
  }

  // --------------------------------------------------------------------- image
  function grayscale(img) {
    const { data, width, height } = img;
    const out = new Uint8Array(width * height);
    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
      out[p] = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
    }
    return out;
  }

  function grayImageData(gray, width, height) {
    const out = new ImageData(width, height);
    for (let i = 0; i < gray.length; i++) {
      const p = i * 4;
      out.data[p] = out.data[p + 1] = out.data[p + 2] = gray[i];
      out.data[p + 3] = 255;
    }
    return out;
  }

  function canvasFromImageData(img) {
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    c.getContext("2d").putImageData(img, 0, 0);
    return c;
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("could not load " + src));
      img.src = src;
    });
  }

  let samplePromise = null;
  function sampleCanvas() {
    if (!samplePromise) {
      samplePromise = loadImage(SAMPLE).then((img) => {
        const c = document.createElement("canvas");
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        c.getContext("2d").drawImage(img, 0, 0);
        return c;
      });
    }
    return samplePromise;
  }

  function cloneImageData(src) {
    return new ImageData(new Uint8ClampedArray(src.data), src.width, src.height);
  }

  // ----------------------------------------------------------------------- LSB
  function lsbCapacity(img, bits) {
    return Math.floor((img.width * img.height * 3 * bits) / 8) - HEADER;
  }

  function lsbEmbed(cover, payload, bits) {
    const cap = lsbCapacity(cover, bits);
    if (payload.length > cap) throw new Error(`payload ${payload.length} B exceeds capacity ${cap} B`);
    const stream = payloadStream(payload);
    const need = stream.length * 8;
    const out = cloneImageData(cover);
    const data = out.data;
    const mask = (1 << bits) - 1;
    let pos = 0;
    for (let i = 0; i < data.length && pos < need; i += 4) {
      for (let ch = 0; ch < 3 && pos < need; ch++) {
        let value = 0;
        for (let b = 0; b < bits; b++) {
          if (pos < need && ((stream[pos >> 3] >> (7 - (pos & 7))) & 1)) value |= 1 << b;
          pos++;
        }
        data[i + ch] = (data[i + ch] & ~mask) | value;
      }
    }
    return out;
  }

  function lsbExtract(stego, bits) {
    const { data, width, height } = stego;
    const total = width * height * 3 * bits;
    const bitsOut = new Uint8Array(total);
    let n = 0;
    for (let i = 0; i < data.length; i += 4) {
      for (let ch = 0; ch < 3; ch++) {
        const v = data[i + ch];
        for (let b = 0; b < bits; b++) bitsOut[n++] = (v >> b) & 1;
      }
    }
    return parseStream(bitsOut);
  }

  // ----------------------------------------------------------------------- PVD
  function pvdRange(diff) {
    for (const range of PVD_RANGES) if (diff >= range[0] && diff <= range[1]) return range;
    return PVD_RANGES[PVD_RANGES.length - 1];
  }

  function pvdCapacity(img) {
    const flat = grayscale(img);
    let total = 0;
    for (let pair = 0; pair + 1 < flat.length; pair += 2) {
      total += pvdRange(Math.abs(flat[pair + 1] - flat[pair]))[2];
    }
    return Math.floor(total / 8) - HEADER;
  }

  function pvdEmbed(cover, payload) {
    const cap = pvdCapacity(cover);
    if (payload.length > cap) throw new Error(`payload ${payload.length} B exceeds capacity ${cap} B`);
    const stream = payloadStream(payload);
    const bits = new Uint8Array(stream.length * 8);
    for (let i = 0; i < bits.length; i++) bits[i] = (stream[i >> 3] >> (7 - (i & 7))) & 1;

    const flat = grayscale(cover);
    let pos = 0;
    for (let pair = 0; pair + 1 < flat.length && pos < bits.length; pair += 2) {
      const p1 = flat[pair], p2 = flat[pair + 1];
      const range = pvdRange(Math.abs(p2 - p1));
      const low = range[0], k = range[2];
      let value = 0;
      for (let j = 0; j < k; j++) value = (value << 1) | (bits[pos + j] || 0);
      pos += k;
      const target = low + value;
      let start = Math.round((p1 + p2 - target) / 2);
      start = Math.max(0, Math.min(255 - target, start));
      flat[pair] = start;
      flat[pair + 1] = start + target;
    }
    return grayImageData(flat, cover.width, cover.height);
  }

  function pvdExtract(stego) {
    const flat = grayscale(stego);
    let total = 0;
    for (let pair = 0; pair + 1 < flat.length; pair += 2) {
      total += pvdRange(Math.abs(flat[pair + 1] - flat[pair]))[2];
    }
    const bits = new Uint8Array(total);
    let n = 0;
    for (let pair = 0; pair + 1 < flat.length; pair += 2) {
      const diff = Math.abs(flat[pair + 1] - flat[pair]);
      const range = pvdRange(diff);
      const value = diff - range[0];
      for (let s = range[2] - 1; s >= 0; s--) bits[n++] = (value >> s) & 1;
    }
    return parseStream(bits);
  }

  // ----------------------------------------------------------------------- EMD
  function emdCapacity(img) {
    const pairs = Math.floor((img.width * img.height) / 2);
    return Math.floor(pairs / 4) - HEADER;
  }

  function emdChange(p1, p2, digit) {
    const f = (p1 + 2 * p2) % 5;
    const delta = (digit - f + 5) % 5;
    if (delta === 0) return [p1, p2];
    let best = null;
    for (let change = -4; change <= 4; change++) {
      if (((change % 5) + 5) % 5 === delta && p1 + change >= 0 && p1 + change <= 255) {
        const cand = [Math.abs(change), 0, change];
        if (!best || cand[0] < best[0] || (cand[0] === best[0] && cand[1] < best[1])) best = cand;
      }
    }
    for (let change = -4; change <= 4; change++) {
      if ((((2 * change) % 5) + 5) % 5 === delta && p2 + change >= 0 && p2 + change <= 255) {
        const cand = [Math.abs(change), 1, change];
        if (!best || cand[0] < best[0] || (cand[0] === best[0] && cand[1] < best[1])) best = cand;
      }
    }
    if (!best) return [p1, p2];
    return best[1] === 0 ? [p1 + best[2], p2] : [p1, p2 + best[2]];
  }

  function bytesToDigits(bytes) {
    const out = new Uint8Array(bytes.length * 4);
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      out[i * 4] = Math.floor(b / 125);
      out[i * 4 + 1] = Math.floor(b / 25) % 5;
      out[i * 4 + 2] = Math.floor(b / 5) % 5;
      out[i * 4 + 3] = b % 5;
    }
    return out;
  }

  function digitsToBytes(digits) {
    const out = [];
    for (let i = 0; i + 3 < digits.length; i += 4) {
      const value = digits[i] * 125 + digits[i + 1] * 25 + digits[i + 2] * 5 + digits[i + 3];
      if (value > 255) break;
      out.push(value);
    }
    return Uint8Array.from(out);
  }

  function emdEmbed(cover, payload) {
    const cap = emdCapacity(cover);
    if (payload.length > cap) throw new Error(`payload ${payload.length} B exceeds capacity ${cap} B`);
    const digits = bytesToDigits(payloadStream(payload));
    const flat = grayscale(cover);
    for (let i = 0; i < digits.length; i++) {
      const pair = 2 * i;
      if (pair + 1 >= flat.length) throw new Error("payload exceeds EMD capacity");
      const [a, b] = emdChange(flat[pair], flat[pair + 1], digits[i]);
      flat[pair] = a;
      flat[pair + 1] = b;
    }
    return grayImageData(flat, cover.width, cover.height);
  }

  function emdExtract(stego) {
    const flat = grayscale(stego);
    const pairs = Math.floor(flat.length / 2);
    const digits = new Uint8Array(pairs);
    for (let i = 0; i < pairs; i++) digits[i] = (flat[2 * i] + 2 * flat[2 * i + 1]) % 5;
    return readPayload(digitsToBytes(digits));
  }

  // ----------------------------------------------------------------------- DCT
  const DCT_BASIS = (() => {
    const B = new Float64Array(64);
    for (let u = 0; u < 8; u++) {
      const a = u === 0 ? Math.sqrt(1 / 8) : Math.sqrt(2 / 8);
      for (let x = 0; x < 8; x++) B[u * 8 + x] = a * Math.cos(((2 * x + 1) * u * Math.PI) / 16);
    }
    return B;
  })();

  function dct8(block, out) {
    const tmp = new Float64Array(64);
    const B = DCT_BASIS;
    for (let u = 0; u < 8; u++) {
      for (let y = 0; y < 8; y++) {
        let s = 0;
        for (let x = 0; x < 8; x++) s += B[u * 8 + x] * block[x * 8 + y];
        tmp[u * 8 + y] = s;
      }
    }
    for (let u = 0; u < 8; u++) {
      for (let v = 0; v < 8; v++) {
        let s = 0;
        for (let y = 0; y < 8; y++) s += B[v * 8 + y] * tmp[u * 8 + y];
        out[u * 8 + v] = s;
      }
    }
  }

  function idct8(coeff, out) {
    const tmp = new Float64Array(64);
    const B = DCT_BASIS;
    for (let x = 0; x < 8; x++) {
      for (let v = 0; v < 8; v++) {
        let s = 0;
        for (let u = 0; u < 8; u++) s += B[u * 8 + x] * coeff[u * 8 + v];
        tmp[x * 8 + v] = s;
      }
    }
    for (let x = 0; x < 8; x++) {
      for (let y = 0; y < 8; y++) {
        let s = 0;
        for (let v = 0; v < 8; v++) s += B[v * 8 + y] * tmp[x * 8 + v];
        out[x * 8 + y] = s;
      }
    }
  }

  function dctCapacity(img) {
    const blocks = Math.floor(img.width / 8) * Math.floor(img.height / 8);
    return Math.floor((blocks * DCT_POSITIONS.length) / 8) - HEADER;
  }

  function dctEmbed(cover, payload, delta) {
    const cap = dctCapacity(cover);
    if (payload.length > cap) throw new Error(`payload ${payload.length} B exceeds capacity ${cap} B`);
    const stream = payloadStream(payload);
    const need = stream.length * 8;
    const w = cover.width, h = cover.height;
    const gray = grayscale(cover);
    const out = cloneImageData(cover);
    const blocksX = Math.floor(w / 8), blocksY = Math.floor(h / 8);
    const block = new Float64Array(64);
    const coeff = new Float64Array(64);
    const back = new Float64Array(64);
    let pos = 0;
    for (let by = 0; by < blocksY && pos < need; by++) {
      for (let bx = 0; bx < blocksX && pos < need; bx++) {
        const ox = bx * 8, oy = by * 8;
        for (let y = 0; y < 8; y++) {
          for (let x = 0; x < 8; x++) block[y * 8 + x] = gray[(oy + y) * w + ox + x];
        }
        dct8(block, coeff);
        for (const [u, v] of DCT_POSITIONS) {
          if (pos >= need) break;
          const bit = (stream[pos >> 3] >> (7 - (pos & 7))) & 1;
          pos++;
          const idx = u * 8 + v;
          const level = Math.round(coeff[idx] / delta);
          coeff[idx] = level * delta + (bit ? delta / 4 : -delta / 4);
        }
        idct8(coeff, back);
        for (let y = 0; y < 8; y++) {
          for (let x = 0; x < 8; x++) {
            const value = Math.max(0, Math.min(255, Math.round(back[y * 8 + x])));
            const p = ((oy + y) * w + ox + x) * 4;
            out.data[p] = out.data[p + 1] = out.data[p + 2] = value;
          }
        }
      }
    }
    return out;
  }

  function dctExtract(stego, delta) {
    const w = stego.width, h = stego.height;
    const gray = grayscale(stego);
    const blocksX = Math.floor(w / 8), blocksY = Math.floor(h / 8);
    const bits = new Uint8Array(blocksX * blocksY * DCT_POSITIONS.length);
    const block = new Float64Array(64);
    const coeff = new Float64Array(64);
    let n = 0;
    for (let by = 0; by < blocksY; by++) {
      for (let bx = 0; bx < blocksX; bx++) {
        const ox = bx * 8, oy = by * 8;
        for (let y = 0; y < 8; y++) {
          for (let x = 0; x < 8; x++) block[y * 8 + x] = gray[(oy + y) * w + ox + x];
        }
        dct8(block, coeff);
        for (const [u, v] of DCT_POSITIONS) {
          const c = coeff[u * 8 + v];
          const level = Math.round(c / delta);
          bits[n++] = c - level * delta > 0 ? 1 : 0;
        }
      }
    }
    return parseStream(bits);
  }

  // ------------------------------------------------------------------- metrics
  function psnrRGB(a, b) {
    let sum = 0, count = 0;
    for (let i = 0; i < a.data.length; i += 4) {
      for (let ch = 0; ch < 3; ch++) {
        const d = a.data[i + ch] - b.data[i + ch];
        sum += d * d;
        count++;
      }
    }
    const mse = sum / count;
    return mse === 0 ? 99 : 10 * Math.log10((255 * 255) / mse);
  }

  function psnrGray(a, b) {
    const ga = grayscale(a), gb = grayscale(b);
    let sum = 0;
    for (let i = 0; i < ga.length; i++) {
      const d = ga[i] - gb[i];
      sum += d * d;
    }
    const mse = sum / ga.length;
    return mse === 0 ? 99 : 10 * Math.log10((255 * 255) / mse);
  }

  // ------------------------------------------------------- chi-square attack
  function gammln(xx) {
    const cof = [76.18009172947146, -86.50532032941677, 24.01409824083091,
      -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
    let x = xx, y = xx;
    let tmp = x + 5.5;
    tmp -= (x + 0.5) * Math.log(tmp);
    let ser = 1.000000000190015;
    for (let j = 0; j < 6; j++) ser += cof[j] / ++y;
    return -tmp + Math.log((2.5066282746310005 * ser) / x);
  }

  function gser(a, x) {
    const eps = 1e-14, itmax = 300;
    let ap = a, sum = 1 / a, del = sum;
    for (let n = 1; n <= itmax; n++) {
      ap++;
      del *= x / ap;
      sum += del;
      if (Math.abs(del) < Math.abs(sum) * eps) break;
    }
    return sum * Math.exp(-x + a * Math.log(x) - gammln(a));
  }

  function gcf(a, x) {
    const eps = 1e-14, itmax = 300, fpmin = 1e-300;
    let b = x + 1 - a, c = 1 / fpmin, d = 1 / b, h = d;
    for (let i = 1; i <= itmax; i++) {
      const an = -i * (i - a);
      b += 2;
      d = an * d + b;
      if (Math.abs(d) < fpmin) d = fpmin;
      c = b + an / c;
      if (Math.abs(c) < fpmin) c = fpmin;
      d = 1 / d;
      const del = d * c;
      h *= del;
      if (Math.abs(del - 1) < eps) break;
    }
    return Math.exp(-x + a * Math.log(x) - gammln(a)) * h;
  }

  function gammaincc(a, x) {
    if (x < 0 || a <= 0) return NaN;
    if (x === 0) return 1;
    if (x < a + 1) return 1 - gser(a, x);
    return gcf(a, x);
  }

  function chiSquareP(img) {
    const hist = new Uint32Array(256);
    const data = img.data;
    for (let i = 0; i < data.length; i += 4) {
      hist[data[i]]++;
      hist[data[i + 1]]++;
      hist[data[i + 2]]++;
    }
    let stat = 0, df = 0;
    for (let k = 0; k < 128; k++) {
      const even = hist[2 * k], odd = hist[2 * k + 1];
      const expected = (even + odd) / 2;
      if (expected > 0) {
        stat += ((even - expected) ** 2) / expected;
        df++;
      }
    }
    return { p: gammaincc(df / 2, stat / 2), stat, df };
  }

  // expose the algorithm layer for debugging without leaking into the UI
  window.StegoLab = {
    lsbCapacity, lsbEmbed, lsbExtract,
    pvdCapacity, pvdEmbed, pvdExtract,
    emdCapacity, emdEmbed, emdExtract,
    dctCapacity, dctEmbed, dctExtract,
    chiSquareP, psnrRGB, psnrGray, bitErrorRate, payloadStream, parseStream,
    grayscale, grayImageData, canvasFromImageData, loadImage, sampleCanvas,
    cloneImageData, sameBytes,
  };
})();

/* Canvas helpers shared by the demos. */
(() => {
  "use strict";

  const { grayscale, canvasFromImageData } = window.StegoLab;
  const DCT_POSITIONS = [[4, 1], [3, 2], [2, 3]];
  const MONO = "11px 'JetBrains Mono', ui-monospace, monospace";
  const SMALL = "10px 'JetBrains Mono', ui-monospace, monospace";

  function fmtBytes(n) {
    // decimal KB, matching the tables in index.html and measured.json
    if (n >= 1000) return `${(n / 1000).toFixed(1)} KB`;
    return `${n} B`;
  }

  function fmtP(p) {
    if (p <= 0) return "0";
    if (p >= 0.99995) return "1.0";
    if (p < 1e-4) return p.toExponential(1);
    return p.toFixed(3);
  }

  function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[ch]));
  }

  function previewText(text, max = 120) {
    const flat = String(text).replace(/\s+/g, " ").trim();
    return flat.length > max ? `${flat.slice(0, max)}…` : flat;
  }

  function clear(ctx, canvas) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#05080c";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  function drawLabel(ctx, text, x, y, colour = "#8b9bb0", font = MONO) {
    ctx.fillStyle = colour;
    ctx.font = font;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, x, y);
  }

  function drawGallery(canvas, items) {
    const ctx = canvas.getContext("2d");
    clear(ctx, canvas);
    const pad = 8, gap = 10, labelH = 22;
    const n = items.length;
    const cellW = (canvas.width - pad * 2 - gap * (n - 1)) / n;
    const cellH = canvas.height - pad * 2 - labelH;

    items.forEach((item, i) => {
      const x = pad + i * (cellW + gap);
      const y = pad;
      ctx.fillStyle = "#080c12";
      ctx.fillRect(x, y, cellW, cellH);

      if (item && item.empty) {
        ctx.save();
        ctx.setLineDash([5, 5]);
        ctx.strokeStyle = "#2a3a4d";
        ctx.strokeRect(x + 0.5, y + 0.5, cellW - 1, cellH - 1);
        ctx.restore();
        drawLabel(ctx, item.empty, x + cellW / 2, y + cellH / 2, "#5c6b7f", SMALL);
      } else if (item && item.draw) {
        item.draw(ctx, x, y, cellW, cellH);
      } else if (item) {
        const src = item.canvas || canvasFromImageData(item.image);
        const scale = Math.min((cellW - 10) / src.width, (cellH - 10) / src.height);
        const dw = Math.max(1, Math.round(src.width * scale));
        const dh = Math.max(1, Math.round(src.height * scale));
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(src, x + (cellW - dw) / 2, y + (cellH - dh) / 2, dw, dh);
      }

      ctx.strokeStyle = "#2a3a4d";
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, cellW - 1, cellH - 1);
      if (item && item.label) drawLabel(ctx, item.label, x + cellW / 2, y + cellH + labelH / 2 + 2);
    });
  }

  function diffImage(a, b) {
    const out = new ImageData(a.width, a.height);
    for (let i = 0; i < a.data.length; i += 4) {
      let d = 0;
      for (let ch = 0; ch < 3; ch++) d = Math.max(d, Math.abs(a.data[i + ch] - b.data[i + ch]));
      const v = Math.min(255, d * 80);
      out.data[i] = out.data[i + 1] = out.data[i + 2] = v;
      out.data[i + 3] = 255;
    }
    return out;
  }

  function lsbPlaneImage(img) {
    const gray = grayscale(img);
    const out = new ImageData(img.width, img.height);
    for (let i = 0; i < gray.length; i++) {
      const v = (gray[i] & 1) * 255;
      const p = i * 4;
      out.data[p] = out.data[p + 1] = out.data[p + 2] = v;
      out.data[p + 3] = 255;
    }
    return out;
  }

  function drawBitPlanes(canvas, cover) {
    // On a phone, eight 35px tiles are unreadable: switch to a 2 x 4 grid.
    const cssW = canvas.getBoundingClientRect().width;
    const narrow = cssW > 0 && cssW < 520;
    const targetW = narrow ? 360 : 960;
    const targetH = narrow ? 540 : 150;
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext("2d");
    clear(ctx, canvas);
    const gray = grayscale(cover);
    const cols = narrow ? 2 : 8;
    const rows = Math.ceil(8 / cols);
    const pad = 8, gap = 6, labelH = 18;
    const cellW = (canvas.width - pad * 2 - gap * (cols - 1)) / cols;
    const cellH = (canvas.height - pad * 2 - gap * (rows - 1) - labelH * rows) / rows;

    for (let bit = 0; bit < 8; bit++) {
      const col = bit % cols;
      const row = Math.floor(bit / cols);
      const x = pad + col * (cellW + gap);
      const y = pad + row * (cellH + labelH + gap);
      const plane = new ImageData(cover.width, cover.height);
      for (let i = 0; i < gray.length; i++) {
        const v = ((gray[i] >> bit) & 1) * 255;
        const p = i * 4;
        plane.data[p] = plane.data[p + 1] = plane.data[p + 2] = v;
        plane.data[p + 3] = 255;
      }
      const src = canvasFromImageData(plane);
      const scale = Math.min((cellW - 6) / src.width, (cellH - 6) / src.height);
      const dw = src.width * scale, dh = src.height * scale;
      ctx.drawImage(src, x + (cellW - dw) / 2, y + (cellH - dh) / 2, dw, dh);
      ctx.strokeStyle = "#2a3a4d";
      ctx.strokeRect(x + 0.5, y + 0.5, cellW - 1, cellH - 1);
      drawLabel(ctx, bit === 0 ? "b0 · LSB" : `b${bit}`, x + cellW / 2, y + cellH + labelH / 2 + 2, bit === 0 ? "#35d0a5" : "#8b9bb0", SMALL);
    }
  }

  function heatColor(t) {
    const stops = [
      [0.0, [10, 16, 28]],
      [0.45, [26, 88, 132]],
      [0.75, [53, 208, 165]],
      [1.0, [255, 180, 84]],
    ];
    let lo = stops[0], hi = stops[stops.length - 1];
    for (let i = 0; i < stops.length - 1; i++) {
      if (t >= stops[i][0] && t <= stops[i + 1][0]) { lo = stops[i]; hi = stops[i + 1]; break; }
    }
    const span = Math.max(1e-6, hi[0] - lo[0]);
    const f = Math.max(0, Math.min(1, (t - lo[0]) / span));
    const rgb = lo[1].map((c, i) => Math.round(c + (hi[1][i] - c) * f));
    return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
  }

  function drawDctBlock(ctx, x, y, w, h, img) {
    const gray = grayscale(img);
    const iw = img.width, ih = img.height;
    const bx = Math.max(0, Math.min(Math.floor(iw / 8) - 1, Math.floor(iw / 16)));
    const by = Math.max(0, Math.min(Math.floor(ih / 8) - 1, Math.floor(ih / 16)));
    const ox = bx * 8, oy = by * 8;

    const block = new Float64Array(64);
    const coeff = new Float64Array(64);
    for (let yy = 0; yy < 8; yy++) {
      for (let xx = 0; xx < 8; xx++) {
        block[yy * 8 + xx] = gray[(oy + yy) * iw + ox + xx];
      }
    }
    // reuse the DCT from the algorithm layer through a tiny local copy
    const B = (() => {
      const basis = new Float64Array(64);
      for (let u = 0; u < 8; u++) {
        const a = u === 0 ? Math.sqrt(1 / 8) : Math.sqrt(2 / 8);
        for (let xx = 0; xx < 8; xx++) basis[u * 8 + xx] = a * Math.cos(((2 * xx + 1) * u * Math.PI) / 16);
      }
      return basis;
    })();
    const tmp = new Float64Array(64);
    for (let u = 0; u < 8; u++) {
      for (let yy = 0; yy < 8; yy++) {
        let s = 0;
        for (let xx = 0; xx < 8; xx++) s += B[u * 8 + xx] * block[xx * 8 + yy];
        tmp[u * 8 + yy] = s;
      }
    }
    for (let u = 0; u < 8; u++) {
      for (let v = 0; v < 8; v++) {
        let s = 0;
        for (let yy = 0; yy < 8; yy++) s += B[v * 8 + yy] * tmp[u * 8 + yy];
        coeff[u * 8 + v] = s;
      }
    }

    let maxLog = 0;
    const mags = new Float64Array(64);
    for (let i = 0; i < 64; i++) {
      mags[i] = Math.log10(Math.abs(coeff[i]) + 1);
      if (mags[i] > maxLog) maxLog = mags[i];
    }

    const size = Math.min(w - 24, h - 44);
    const cell = size / 8;
    const gx = x + (w - size) / 2;
    const gy = y + 20;

    for (let u = 0; u < 8; u++) {
      for (let v = 0; v < 8; v++) {
        ctx.fillStyle = heatColor(maxLog > 0 ? mags[u * 8 + v] / maxLog : 0);
        ctx.fillRect(gx + v * cell, gy + u * cell, Math.ceil(cell) - 1, Math.ceil(cell) - 1);
      }
    }
    ctx.strokeStyle = "#e7eef7";
    ctx.lineWidth = 1.4;
    for (const [u, v] of DCT_POSITIONS) {
      ctx.strokeRect(gx + v * cell + 0.7, gy + u * cell + 0.7, cell - 2.4, cell - 2.4);
    }

    ctx.fillStyle = "#8b9bb0";
    ctx.font = SMALL;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(`8×8 DCT · block ${bx},${by}`, gx, y + 3);
    ctx.textAlign = "center";
    ctx.fillText("outlined = modified", gx + size / 2, gy + size + 6);
  }

  window.StegoUI = {
    fmtBytes, fmtP, escapeHtml, previewText,
    drawGallery, drawBitPlanes, drawDctBlock, diffImage, lsbPlaneImage,
  };
})();
