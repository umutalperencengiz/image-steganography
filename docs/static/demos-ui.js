/* Demo wiring: load a cover, run an embedding, draw the result.

   All computation is local. The only network request is the sample JPEG,
   which is served from the same folder as this page. */
(() => {
  "use strict";

  const {
    lsbCapacity, lsbEmbed, lsbExtract,
    pvdCapacity, pvdEmbed, pvdExtract,
    emdCapacity, emdEmbed, emdExtract,
    dctCapacity, dctEmbed, dctExtract,
    chiSquareP, psnrRGB, psnrGray, bitErrorRate,
    grayscale, canvasFromImageData, loadImage, sampleCanvas, sameBytes,
  } = window.StegoLab;
  const {
    fmtBytes, fmtP, escapeHtml, previewText,
    drawGallery, drawBitPlanes, drawDctBlock, diffImage, lsbPlaneImage,
  } = window.StegoUI;

  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const states = new Map();
  let attackSeq = 0;

  // ------------------------------------------------------------------ helpers
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

  function setStatus(state, html, cls) {
    const out = state.el.querySelector('[data-out="stat"]');
    if (out) {
      out.innerHTML = html;
      out.classList.remove("ok", "no");
      if (cls) out.classList.add(cls);
      return;
    }
    const cap = state.el.querySelector("[data-cap-status]");
    if (cap) {
      cap.textContent = html.replace(/<[^>]*>/g, "");
      cap.classList.remove("is-busy", "is-done");
      if (cls === "ok") cap.classList.add("is-done");
      if (cls === "no") cap.classList.add("is-busy");
    }
  }

  function setCapStatus(state, text, cls) {
    const cap = state.el.querySelector("[data-cap-status]");
    if (!cap) return;
    cap.textContent = text;
    cap.classList.remove("is-busy", "is-done");
    if (cls === "ok") cap.classList.add("is-done");
    if (cls === "no") cap.classList.add("is-busy");
  }

  function knob(state, name) {
    const el = state.el.querySelector(`[data-knob="${name}"]`);
    return el ? el.value : null;
  }

  function payloadOf(state) {
    const msg = state.el.querySelector("[data-msg]");
    return encoder.encode(msg ? msg.value : "");
  }

  function updateLen(state) {
    const msg = state.el.querySelector("[data-msg]");
    if (!msg) return;
    const n = encoder.encode(msg.value).length;
    state.el.querySelectorAll('[data-out="len"]').forEach((el) => { el.textContent = `${n} B`; });
  }

  function randomBytes(n) {
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i += 65536) {
      crypto.getRandomValues(out.subarray(i, Math.min(n, i + 65536)));
    }
    return out;
  }

  async function jpegRoundTrip(source, quality) {
    const url = source.toDataURL("image/jpeg", quality / 100);
    const img = await loadImage(url);
    const c = document.createElement("canvas");
    c.width = source.width;
    c.height = source.height;
    c.getContext("2d").drawImage(img, 0, 0);
    return c;
  }

  function coverSummary(state) {
    const c = state.cover;
    switch (state.kind) {
      case "lsb": {
        const bits = Number(knob(state, "bits") || 1);
        return `cover ${c.width} × ${c.height} · capacity <b>${fmtBytes(lsbCapacity(c, bits))}</b> at ${bits} bit/channel`;
      }
      case "pvd":
        return `cover ${c.width} × ${c.height} · capacity <b>${fmtBytes(pvdCapacity(c))}</b> · data-dependent`;
      case "emd":
        return `cover ${c.width} × ${c.height} · capacity <b>${fmtBytes(emdCapacity(c))}</b> · one digit per pair`;
      case "dct":
        return `cover ${c.width} × ${c.height} · capacity <b>${fmtBytes(dctCapacity(c))}</b> · ${Math.floor(c.width / 8) * Math.floor(c.height / 8)} blocks`;
      case "robustness":
        return `cover ${c.width} × ${c.height} · DCT capacity <b>${fmtBytes(dctCapacity(c))}</b> limits the payload`;
      default:
        return `cover ${c.width} × ${c.height}`;
    }
  }

  function drawCurrent(state) {
    const canvas = state.el.querySelector("canvas");
    if (!canvas) return;
    const cover = state.cover;
    if (!cover) return;

    if (state.kind === "planes") {
      drawBitPlanes(canvas, cover);
      return;
    }

    if (state.kind === "steganalysis") {
      const img = state.stego || cover;
      const fill = state.fill || 0;
      drawGallery(canvas, [
        { image: cover, label: "cover" },
        { image: lsbPlaneImage(img), label: `LSB plane · ${fill}% filled` },
      ]);
      return;
    }

    if (state.kind === "robustness") {
      drawGallery(canvas, [
        { image: cover, label: "cover" },
        { empty: "JPEG channel", label: "re-encode" },
        { empty: "extract again", label: "recovered payload" },
      ]);
      return;
    }

    const payloadLabel = state.payload ? `stego · ${fmtBytes(state.payload.length)}` : "stego";
    const items = [{ image: cover, label: "cover" }];
    if (state.stego) {
      items.push({ image: state.stego, label: payloadLabel });
      items.push({ image: diffImage(cover, state.stego), label: "difference ×80" });
    } else {
      items.push({ empty: "embed to fill" });
      items.push({ empty: "changed pixels" });
    }

    if (state.kind === "dct") {
      items[2] = {
        draw: (ctx, x, y, w, h) => drawDctBlock(ctx, x, y, w, h, state.stego || cover),
        label: "DCT coefficients",
      };
    }
    drawGallery(canvas, items);
  }

  function setCover(state, canvas, isSample) {
    state.coverCanvas = canvas;
    state.cover = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
    state.stego = null;
    state.stegoCanvas = null;
    state.payload = null;
    state.fill = 0;
    drawCurrent(state);
    setCapStatus(state, `${isSample ? "sample cover" : "uploaded cover"} · ${canvas.width} × ${canvas.height}`, "ok");
    if (state.kind !== "planes" && state.kind !== "steganalysis") setStatus(state, coverSummary(state), "");
  }

  async function useSample(state) {
    try {
      setCover(state, await sampleCanvas(), true);
      if (state.kind === "steganalysis") await attackRun(state);
    } catch (err) {
      setStatus(state, `could not load the sample cover — ${escapeHtml(err.message)}`, "no");
    }
  }

  async function useUpload(state, file) {
    try {
      const url = URL.createObjectURL(file);
      const img = await loadImage(url);
      URL.revokeObjectURL(url);
      let w = img.naturalWidth, h = img.naturalHeight;
      const max = 1200;
      if (Math.max(w, h) > max) {
        const s = max / Math.max(w, h);
        w = Math.round(w * s);
        h = Math.round(h * s);
      }
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      setCover(state, c, false);
      if (state.kind === "steganalysis") await attackRun(state);
    } catch (err) {
      setStatus(state, `could not read that image — ${escapeHtml(err.message)}`, "no");
    }
  }

  async function ensureCover(state) {
    if (state.cover) return state.cover;
    setCover(state, await sampleCanvas(), true);
    return state.cover;
  }

  // -------------------------------------------------------------- LSB handlers
  async function lsbDoEmbed(state) {
    const cover = await ensureCover(state);
    const bits = Number(knob(state, "bits") || 1);
    const payload = payloadOf(state);
    const cap = lsbCapacity(cover, bits);
    if (payload.length > cap) {
      setStatus(state, `payload <b>${fmtBytes(payload.length)}</b> exceeds <b>${fmtBytes(cap)}</b> at ${bits} bit/channel`, "no");
      return;
    }
    const stego = lsbEmbed(cover, payload, bits);
    state.stego = stego;
    state.stegoCanvas = canvasFromImageData(stego);
    state.payload = payload;
    drawCurrent(state);
    const psnr = psnrRGB(cover, stego);
    setStatus(state, `hidden <b>${fmtBytes(payload.length)}</b> · capacity ${fmtBytes(cap)} · PSNR <b>${psnr.toFixed(1)} dB</b> · ${bits} bit/channel`, "ok");
  }

  async function lsbDoExtract(state) {
    const cover = await ensureCover(state);
    const bits = Number(knob(state, "bits") || 1);
    const src = state.stego || cover;
    try {
      const rec = lsbExtract(src, bits);
      const ok = state.payload ? sameBytes(rec, state.payload) : null;
      const verdict = ok === null
        ? "no reference payload to compare"
        : (ok ? '<span class="ok">matches the embedded message</span>' : '<span class="no">does not match</span>');
      setStatus(state, `<b>${fmtBytes(rec.length)}</b> recovered · ${verdict}<br><span style="color:var(--muted)">“${escapeHtml(previewText(decoder.decode(rec)))}”</span>`, ok === false ? "no" : "ok");
    } catch (err) {
      setStatus(state, `extraction failed — ${escapeHtml(err.message)}. ${state.stego ? "The bits changed after embedding." : "Embed a message first, or load a stego image."}`, "no");
    }
  }

  // -------------------------------------------------------------- PVD handlers
  async function pvdDoEmbed(state) {
    const cover = await ensureCover(state);
    const payload = payloadOf(state);
    const cap = pvdCapacity(cover);
    if (payload.length > cap) {
      setStatus(state, `payload <b>${fmtBytes(payload.length)}</b> exceeds <b>${fmtBytes(cap)}</b>`, "no");
      return;
    }
    const stego = pvdEmbed(cover, payload);
    state.stego = stego;
    state.stegoCanvas = canvasFromImageData(stego);
    state.payload = payload;
    drawCurrent(state);
    const psnr = psnrGray(cover, stego);
    setStatus(state, `hidden <b>${fmtBytes(payload.length)}</b> · capacity ${fmtBytes(cap)} · PSNR <b>${psnr.toFixed(1)} dB</b> · grayscale`, "ok");
  }

  async function pvdDoExtract(state) {
    const cover = await ensureCover(state);
    const src = state.stego || cover;
    try {
      const rec = pvdExtract(src);
      const ok = state.payload ? sameBytes(rec, state.payload) : null;
      const verdict = ok === null ? "no reference payload" : (ok ? '<span class="ok">matches the embedded message</span>' : '<span class="no">does not match</span>');
      setStatus(state, `<b>${fmtBytes(rec.length)}</b> recovered · ${verdict}<br><span style="color:var(--muted)">“${escapeHtml(previewText(decoder.decode(rec)))}”</span>`, ok === false ? "no" : "ok");
    } catch (err) {
      setStatus(state, `extraction failed — ${escapeHtml(err.message)}. ${state.stego ? "The difference histogram changed." : "Embed a message first."}`, "no");
    }
  }

  // -------------------------------------------------------------- EMD handlers
  function showEmdDigits(state) {
    const box = state.el.querySelector('[data-out="digits"]');
    if (!box) return;
    if (!state.cover || !state.stego) { box.innerHTML = ""; return; }
    const a = grayscale(state.cover), b = grayscale(state.stego);
    const rows = [];
    for (let i = 0; i < 8; i++) {
      const p = 2 * i;
      const before = (a[p] + 2 * a[p + 1]) % 5;
      const digit = (b[p] + 2 * b[p + 1]) % 5;
      let moved = "—", delta = 0;
      if (b[p] !== a[p]) { moved = "p1"; delta = b[p] - a[p]; }
      else if (b[p + 1] !== a[p + 1]) { moved = "p2"; delta = b[p + 1] - a[p + 1]; }
      rows.push(`#${i} · f ${before} → ${digit} · ${moved}${delta ? ` ${delta > 0 ? "+" : ""}${delta}` : ""}`);
    }
    box.innerHTML = rows.map((r) => `<div>${r}</div>`).join("");
  }

  async function emdDoEmbed(state) {
    const cover = await ensureCover(state);
    const payload = payloadOf(state);
    const cap = emdCapacity(cover);
    if (payload.length > cap) {
      setStatus(state, `payload <b>${fmtBytes(payload.length)}</b> exceeds <b>${fmtBytes(cap)}</b>`, "no");
      return;
    }
    const stego = emdEmbed(cover, payload);
    state.stego = stego;
    state.stegoCanvas = canvasFromImageData(stego);
    state.payload = payload;
    drawCurrent(state);
    showEmdDigits(state);
    const psnr = psnrGray(cover, stego);
    setStatus(state, `hidden <b>${fmtBytes(payload.length)}</b> · capacity ${fmtBytes(cap)} · PSNR <b>${psnr.toFixed(1)} dB</b> · base-5`, "ok");
  }

  async function emdDoExtract(state) {
    const cover = await ensureCover(state);
    const src = state.stego || cover;
    try {
      const rec = emdExtract(src);
      const ok = state.payload ? sameBytes(rec, state.payload) : null;
      const verdict = ok === null ? "no reference payload" : (ok ? '<span class="ok">matches the embedded message</span>' : '<span class="no">does not match</span>');
      setStatus(state, `<b>${fmtBytes(rec.length)}</b> recovered · ${verdict}<br><span style="color:var(--muted)">“${escapeHtml(previewText(decoder.decode(rec)))}”</span>`, ok === false ? "no" : "ok");
    } catch (err) {
      setStatus(state, `extraction failed — ${escapeHtml(err.message)}. ${state.stego ? "The base-5 digits changed." : "Embed a message first."}`, "no");
    }
  }

  // -------------------------------------------------------------- DCT handlers
  async function dctDoEmbed(state) {
    const cover = await ensureCover(state);
    const delta = Number(knob(state, "delta") || 24);
    const payload = payloadOf(state);
    const cap = dctCapacity(cover);
    if (payload.length > cap) {
      setStatus(state, `payload <b>${fmtBytes(payload.length)}</b> exceeds <b>${fmtBytes(cap)}</b>`, "no");
      return;
    }
    const stego = dctEmbed(cover, payload, delta);
    state.stego = stego;
    state.stegoCanvas = canvasFromImageData(stego);
    state.payload = payload;
    state.delta = delta;
    drawCurrent(state);
    const psnr = psnrGray(cover, stego);
    setStatus(state, `hidden <b>${fmtBytes(payload.length)}</b> · capacity ${fmtBytes(cap)} · PSNR <b>${psnr.toFixed(1)} dB</b> · Δ=${delta}`, "ok");
  }

  async function dctDoExtract(state) {
    const cover = await ensureCover(state);
    const delta = state.delta || Number(knob(state, "delta") || 24);
    const src = state.stego || cover;
    try {
      const rec = dctExtract(src, delta);
      const ok = state.payload ? sameBytes(rec, state.payload) : null;
      const verdict = ok === null ? "no reference payload" : (ok ? '<span class="ok">matches the embedded message</span>' : '<span class="no">does not match</span>');
      setStatus(state, `<b>${fmtBytes(rec.length)}</b> recovered · ${verdict}<br><span style="color:var(--muted)">“${escapeHtml(previewText(decoder.decode(rec)))}”</span>`, ok === false ? "no" : "ok");
    } catch (err) {
      setStatus(state, `extraction failed — ${escapeHtml(err.message)}. ${state.stego ? "Use the Δ that was used to embed." : "Embed a message first."}`, "no");
    }
  }

  async function dctDoJpeg(state) {
    if (!state.stego) await dctDoEmbed(state);
    if (!state.stego) return;
    const q = Number(knob(state, "quality") || 85);
    const delta = state.delta || Number(knob(state, "delta") || 24);
    const payload = state.payload;
    try {
      const jpegCanvas = await jpegRoundTrip(state.stegoCanvas, q);
      const data = jpegCanvas.getContext("2d").getImageData(0, 0, jpegCanvas.width, jpegCanvas.height);
      const rec = dctExtract(data, delta);
      const ber = bitErrorRate(rec, payload);
      const verdict = ber === 0
        ? '<span class="ok">payload recovered exactly</span>'
        : `<span class="no">${(ber * 100).toFixed(1)}% of bits wrong</span>`;
      setStatus(state, `JPEG q${q} · BER <b>${ber.toFixed(3)}</b> · ${verdict}<br><span style="color:var(--muted)">“${escapeHtml(previewText(decoder.decode(rec)))}”</span>`, ber === 0 ? "ok" : "no");
    } catch (err) {
      setStatus(state, `JPEG q${q} · <span class="no">header lost — payload unrecoverable</span>`, "no");
    }
  }

  // ------------------------------------------------------- robustness handler
  async function robustnessRun(state) {
    const cover = await ensureCover(state);
    const payload = payloadOf(state);
    const q = Number(knob(state, "quality") || 85);
    const lab = state.el.querySelector('[data-out="lab"]');
    lab.innerHTML = "";

    const methods = [
      { name: "LSB", note: "1 bit/channel", embed: (c, p) => lsbEmbed(c, p, 1), extract: (c) => lsbExtract(c, 1) },
      { name: "PVD", note: "spatial · grayscale", embed: pvdEmbed, extract: pvdExtract },
      { name: "EMD", note: "base-5 · grayscale", embed: emdEmbed, extract: emdExtract },
      { name: "DCT", note: "QIM · Δ=24", embed: (c, p) => dctEmbed(c, p, 24), extract: (c) => dctExtract(c, 24) },
    ];

    let alive = 0;
    for (const method of methods) {
      let label = "lost", cls = "no", detail = "";
      try {
        const stego = method.embed(cover, payload);
        const check = method.extract(stego);
        if (!sameBytes(check, payload)) throw new Error("lossless round-trip failed");
        const jpegCanvas = await jpegRoundTrip(canvasFromImageData(stego), q);
        const data = jpegCanvas.getContext("2d").getImageData(0, 0, jpegCanvas.width, jpegCanvas.height);
        const rec = method.extract(data);
        const ber = bitErrorRate(rec, payload);
        alive++;
        label = ber.toFixed(3);
        cls = ber === 0 ? "ok" : "no";
        detail = `BER ${(ber * 100).toFixed(1)}%`;
      } catch (err) {
        detail = err.message;
        if (/capacity/.test(err.message)) label = "too large";
      }
      lab.insertAdjacentHTML("beforeend",
        `<div class="lab-row" title="${escapeHtml(detail)}"><span class="name">${method.name}</span><span class="note">${method.note}</span><span class="ber ${cls}">${label}</span></div>`);
      await tick();
    }
    setStatus(state, `JPEG q${q} · ${alive}/4 payloads recovered`, alive > 0 ? "ok" : "no");
  }

  // ---------------------------------------------------- steganalysis handler
  async function attackRun(state) {
    const cover = await ensureCover(state);
    const seq = ++attackSeq;
    const fill = Number(knob(state, "fill") || 0);
    let img = cover;
    let embedded = 0;
    if (fill > 0) {
      const cap = lsbCapacity(cover, 1);
      embedded = Math.max(1, Math.floor((cap * fill) / 100));
      img = lsbEmbed(cover, randomBytes(embedded), 1);
    }
    if (seq !== attackSeq) return;
    state.stego = img;
    state.fill = fill;
    drawCurrent(state);

    const { p, stat, df } = chiSquareP(img);
    const flagged = p >= 0.95;
    const verdict = flagged
      ? (fill === 0
        ? '<span class="no">cover already looks random — no fill applied</span>'
        : '<span class="no">plane looks random — flagged as LSB</span>')
      : (p < 0.05 ? '<span class="ok">below the flag threshold</span>' : "inconclusive");
    setStatus(state, `fill <b>${fill}%</b> · ${fmtBytes(embedded)} embedded · χ² ${stat.toFixed(0)} · df ${df} · p = <b>${fmtP(p)}</b> · ${verdict}<div class="pbar"><i style="width:${Math.min(100, p * 100).toFixed(1)}%"></i></div>`, flagged ? "no" : "ok");
  }

  // ------------------------------------------------------------------ wiring
  async function initDemo(state) {
    if (state.ready) return;
    state.ready = true;
    if (state.kind === "planes") {
      try {
        const c = await sampleCanvas();
        state.coverCanvas = c;
        state.cover = c.getContext("2d").getImageData(0, 0, c.width, c.height);
        drawBitPlanes(state.el.querySelector("canvas"), state.cover);
        setCapStatus(state, `sample cover · ${c.width} × ${c.height} · 8 bit planes`, "ok");
      } catch (err) {
        setStatus(state, `could not load the sample cover — ${escapeHtml(err.message)}`, "no");
      }
      return;
    }
    await useSample(state);
  }

  function onAction(state, action) {
    switch (action) {
      case "embed":
        if (state.kind === "lsb") return lsbDoEmbed(state);
        if (state.kind === "pvd") return pvdDoEmbed(state);
        if (state.kind === "emd") return emdDoEmbed(state);
        if (state.kind === "dct") return dctDoEmbed(state);
        return undefined;
      case "extract":
        if (state.kind === "lsb") return lsbDoExtract(state);
        if (state.kind === "pvd") return pvdDoExtract(state);
        if (state.kind === "emd") return emdDoExtract(state);
        if (state.kind === "dct") return dctDoExtract(state);
        return undefined;
      case "jpeg":
        if (state.kind === "dct") return dctDoJpeg(state);
        return undefined;
      case "run":
        if (state.kind === "robustness") return robustnessRun(state);
        return undefined;
      case "attack":
        if (state.kind === "steganalysis") return attackRun(state);
        return undefined;
      default:
        return undefined;
    }
  }

  document.querySelectorAll("[data-demo]").forEach((el) => {
    const state = {
      el,
      kind: el.dataset.demo,
      ready: false,
      cover: null,
      coverCanvas: null,
      stego: null,
      stegoCanvas: null,
      payload: null,
      delta: null,
      fill: 0,
    };
    states.set(el, state);

    const msg = el.querySelector("[data-msg]");
    if (msg) {
      msg.addEventListener("input", () => updateLen(state));
      updateLen(state);
    }

    el.querySelectorAll("[data-knob]").forEach((input) => {
      const out = el.querySelector(`[data-out="${input.dataset.knob}"]`);
      const sync = () => { if (out) out.textContent = input.value; };
      input.addEventListener("input", sync);
      sync();
      if (state.kind === "lsb" && input.dataset.knob === "bits") {
        input.addEventListener("input", () => { if (state.cover) setStatus(state, coverSummary(state), ""); });
      }
    });

    if (state.kind === "steganalysis") {
      const fill = el.querySelector('[data-knob="fill"]');
      if (fill) {
        let timer = 0;
        fill.addEventListener("input", () => {
          clearTimeout(timer);
          timer = setTimeout(() => attackRun(state), 60);
        });
      }
    }

    el.querySelectorAll("[data-act]").forEach((btn) => {
      btn.addEventListener("click", () => onAction(state, btn.dataset.act));
    });

    el.querySelectorAll("[data-cap]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (btn.dataset.cap === "sample") useSample(state);
        else if (btn.dataset.cap === "upload") {
          const file = el.querySelector("[data-file]");
          if (file) file.click();
        }
      });
    });

    const file = el.querySelector("[data-file]");
    if (file) {
      file.addEventListener("change", () => {
        const picked = file.files && file.files[0];
        if (picked) useUpload(state, picked);
        file.value = "";
      });
    }
  });

  document.addEventListener("steg:view", (event) => {
    const view = event.detail.view;
    document.querySelectorAll(`.view[data-view="${view}"] [data-demo]`).forEach((el) => {
      const state = states.get(el);
      if (state) initDemo(state);
    });
  });

  // the first view is shown before this listener exists, so prime it here
  document.querySelectorAll(".view").forEach((view) => {
    if (view.hidden) return;
    view.querySelectorAll("[data-demo]").forEach((el) => {
      const state = states.get(el);
      if (state) initDemo(state);
    });
  });

  // the bit-plane strip changes layout at 520px; redraw it when the breakpoint flips
  let lastNarrow = window.matchMedia("(max-width: 520px)").matches;
  window.addEventListener("resize", () => {
    const narrow = window.matchMedia("(max-width: 520px)").matches;
    if (narrow === lastNarrow) return;
    lastNarrow = narrow;
    states.forEach((state) => {
      if (state.kind === "planes" && state.cover) {
        drawBitPlanes(state.el.querySelector("canvas"), state.cover);
      }
    });
  });
})();
