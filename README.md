# Image steganography — four classical embeddings, measured

[![verify](https://github.com/umutalperencengiz/image-steganography/actions/workflows/verify.yml/badge.svg)](https://github.com/umutalperencengiz/image-steganography/actions/workflows/verify.yml)

**Live demo: https://umutalperencengiz.github.io/image-steganography/** — no
install, no build step. Every embedding, extraction, JPEG round-trip and
chi-square test runs in the browser against the same cover image the Python
reference measures.

A from-scratch reference implementation of four image-steganography methods, a
browser port of the same algorithms, and a static site that runs every demo live.
GitHub Pages serves [`docs/`](docs/) on every push to `main`; the
[`verify` workflow](.github/workflows/verify.yml) runs the Python reference on
Ubuntu to regenerate the measurements and figures from a clean checkout.

To preview the site locally, serve `docs/` over HTTP (the demos load a sample
JPEG and use canvas, so `file://` is not enough):

```powershell
cd docs
python -m http.server 8899 --bind 127.0.0.1
# http://localhost:8899/
```

## What is here

| Path | Purpose |
| --- | --- |
| `stego.py` | Reference implementations: LSB, PVD, EMD, DCT/QIM; PSNR, SSIM, BER. |
| `evaluate.py` | Runs all four methods on the same cover and writes `docs/data/measured.json`. |
| `make_figures.py` | Renders the static figures in `docs/assets/`. |
| `docs/index.html` | The presentation site: overview, one tab per method, robustness, steganalysis. |
| `docs/static/demos.js` | Browser ports of the four algorithms and the chi-square attack. |
| `docs/static/demos-ui.js` | Demo wiring: load, embed, extract, JPEG round-trip, drawing. |
| `docs/data/measured.json` | Every number quoted on the site. |

The Python and JavaScript versions use the same 8-byte header (`STG1` + a
big-endian 32-bit length) and the same bit order, so the tables and the live
demos describe one design rather than two unrelated implementations. On the
1,024-byte payload the browser port measures within 0.1 dB of the Python
reference for all four methods: LSB 71.64 vs 71.59, PVD 59.68 vs 59.66,
EMD 67.82 vs 67.80, DCT 45.39 vs 45.48.

## Methods

- **LSB substitution** — replaces 1–3 low bits per RGB channel. Capacity is
  `width × height × 3 × bits / 8` minus the header. The payload is visually
  invisible and completely destroyed by any lossy re-encode.
- **PVD (Wu–Tsai)** — hides bits in the difference of a pixel pair. The range
  table gives 3 bits to flat pairs and up to 7 bits to high-contrast pairs; the
  pair's mean brightness is preserved by shifting both pixels together.
- **EMD (Zhang–Wang)** — packs a base-5 digit into a pair with at most one
  pixel changed by ±1. Four digits encode one byte; the extractor recomputes
  `(p1 + 2·p2) mod 5`.
- **DCT/QIM** — quantisation index modulation on three mid-frequency
  coefficients of every 8 × 8 block. A bit is written a quarter-step either
  side of the quantisation centre, which is why the payload survives JPEG
  where the spatial methods do not.

## Measured results

Cover: the 640 × 480 centre crop of a 1024 × 768 photograph (Unsplash via
picsum.photos, id 1015). Payload for the quality columns: the same 1,024-byte
text. “Full” uses random bytes at each method's capacity.

| Method | Domain | Capacity | PSNR · 1 KB | PSNR · full | JPEG q85 |
| --- | --- | ---: | ---: | ---: | ---: |
| LSB · 1 bit | spatial · RGB | 115.2 KB | 71.6 dB | 51.1 dB | lost |
| LSB · 2 bits | spatial · RGB | 230.4 KB | 68.1 dB | 44.1 dB | lost |
| LSB · 3 bits | spatial · RGB | 345.6 KB | 63.2 dB | 37.9 dB | lost |
| PVD | spatial · gray | 64.2 KB | 59.7 dB | 23.4 dB | lost |
| EMD | spatial · gray | 38.4 KB | 67.8 dB | 52.1 dB | lost |
| DCT · QIM | transform · gray | 1.8 KB | 45.5 dB | 43.1 dB | 0.0 BER |

“Lost” means the 8-byte header did not survive the JPEG round-trip, so the
payload length is unknown and nothing can be recovered. DCT/QIM holds the
payload at q95, q90 and q85, and loses it at q75 and q50.

The chi-square attack on the same cover rises from `p = 0` on the untouched
image to `p = 1.0` when the LSB plane is full:

| Plane filled | 0% | 25% | 50% | 75% | 90% | 100% |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| chi-square p | 0 | 0 | 2.9e-112 | 8.4e-21 | 0.404 | 1.0 |

A 1 KB message touches under 1% of a 115 KB capacity, so it is not detectable
by this attack. Capacity is a detection risk as well as a quality cost.

## Reproducing

The scripts resolve paths from their own location, so a clean clone runs from
any working directory and on any OS. This is exactly what the `verify` workflow
does on Ubuntu whenever `main` is pushed:

```bash
python -m pip install -r requirements.txt
python evaluate.py      # rewrites docs/data/measured.json + cover derivatives
python make_figures.py  # rewrites the PNG figures in docs/assets/
```

On Windows with a virtual environment:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt

python evaluate.py
python make_figures.py
```

`evaluate.py` also verifies that every method recovers the payload exactly from
the lossless stego image before writing the JSON.

The browser's JPEG encoder is not the Python encoder, so the live robustness
lab can report slightly different BER values. The ordering — spatial methods
lost, transform method alive — is the reproducible part.

## Scope and honest limitations

- These are teaching implementations of classical methods, not a covert
  communication product. LSB/PVD/EMD have no key, no error correction and no
  resistance to resizing or cropping.
- DCT/QIM survives JPEG because it writes where JPEG keeps information. It is
  not robust to geometric transforms, and its capacity is two orders of
  magnitude below LSB.
- The chi-square attack is one detector, not a proof of undetectability. Modern
  steganalysis uses rich models and learned classifiers.
- The payload is hidden, not encrypted. A real system should encrypt the
  payload and then embed the ciphertext.

## References

- J. Trithemius, *Steganographia*, 1499.
- A. Westfeld and A. Pfitzmann, “Attacks on Steganographic Systems,” IH 1999.
- N. Provos and P. Honeyman, “Hide and Seek: An Introduction to Steganography,”
  *IEEE Security & Privacy*, 2003.
- D.-C. Wu and W.-H. Tsai, “A steganographic method for images by
  pixel-value differencing,” *Pattern Recognition Letters*, 2003.
- X. Zhang and S. Wang, “Efficient Steganographic Embedding by Exploiting
  Modification Direction,” *IEEE Communications Letters*, 2006.
- I. Cox, M. Miller, J. Bloom, J. Fridrich and T. Kalker, *Digital
  Watermarking and Steganography*, 2008.
- J. Fridrich, *Steganography in Digital Media*, 2009.

Cover photo: Unsplash via [picsum.photos](https://picsum.photos/) (id 1015).
