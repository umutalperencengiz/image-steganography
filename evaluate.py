"""Measure the four reference methods and write docs/data/measured.json.

Everything here runs on the same 640x480 cover that the browser demos load, so
the numbers on the site describe the demo image, not a different benchmark.
"""

from __future__ import annotations

import io
import json
import time

import numpy as np
from PIL import Image
from scipy.stats import chi2

import stego

ROOT = r"C:\Users\umuta\OneDrive\Masaüstü\ImageSteganography"
ASSETS = ROOT + r"\docs\assets"
DATA = ROOT + r"\docs\data"

PAYLOAD_BYTES = 1024
MESSAGE = (
    "The first recorded use of the term was in 1499, when Johannes Trithemius "
    "published Steganographia, a treatise on cryptography disguised as a book "
    "on magic. The word itself combines steganos (covered) with graphein (to "
    "write): the point has never been the cipher, it is the concealment of the "
    "fact that a message exists at all. "
)


def make_payload(n: int = PAYLOAD_BYTES) -> bytes:
    text = (MESSAGE * ((n // len(MESSAGE)) + 1)).encode("utf-8")
    return text[:n]


def jpeg_roundtrip(img: Image.Image, quality: int) -> Image.Image:
    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=quality, subsampling=0)
    buf.seek(0)
    return Image.open(buf).convert(img.mode)


def jpeg_ber(extract, stego_img: Image.Image, payload: bytes, quality: int) -> dict:
    try:
        recovered = extract(jpeg_roundtrip(stego_img, quality))
        return {"ber": round(stego.bit_error_rate(recovered, payload), 4), "lost": False}
    except Exception:
        return {"ber": 0.5, "lost": True}


def chi_square_p(gray: np.ndarray) -> float:
    hist = np.bincount(gray.ravel(), minlength=256).astype(np.float64)
    even, odd = hist[0::2], hist[1::2]
    expected = (even + odd) / 2.0
    mask = expected > 0
    stat = float(np.sum(((even[mask] - expected[mask]) ** 2) / expected[mask]))
    return float(chi2.sf(stat, df=int(mask.sum())))


def main() -> None:
    full = Image.open(ASSETS + r"\cover_raw.jpg").convert("RGB")
    full.save(ASSETS + r"\cover.jpg", quality=92)

    # centre 4:3 crop used by the demos (fast enough for a phone browser)
    w, h = full.size
    crop = full.crop(((w - 640) // 2, (h - 480) // 2, (w + 640) // 2, (h + 480) // 2))
    crop.save(ASSETS + r"\cover_demo.jpg", quality=94)

    cover = crop
    gray_cover = np.asarray(cover.convert("L"), dtype=np.uint8)
    payload = make_payload()
    rng = np.random.default_rng(7)
    results: dict = {
        "cover": {
            "file": "assets/cover_demo.jpg",
            "width": cover.width,
            "height": cover.height,
            "source": "Unsplash via picsum.photos (id 1015)",
        },
        "payload": {"bytes": len(payload), "text": payload.decode("utf-8")},
        "jpeg_qualities": [95, 90, 85, 75, 50],
        "lsb": {"bits_per_channel": []},
    }

    # ------------------------------------------------------------------- LSB
    for bits in (1, 2, 3):
        t0 = time.perf_counter()
        stego_img = stego.lsb_embed(cover, payload, bits=bits)
        embed_ms = (time.perf_counter() - t0) * 1000
        stego_arr = np.asarray(stego_img)
        row = {
            "bits": bits,
            "capacity_bytes": stego.lsb_capacity(cover.size[::-1], bits),
            "psnr_db": round(stego.psnr(np.asarray(cover), stego_arr), 2),
            "ssim": round(stego.ssim(np.asarray(cover), stego_arr), 4),
            "embed_ms": round(embed_ms, 1),
            "ber": {},
        }
        for q in results["jpeg_qualities"]:
            row["ber"][str(q)] = jpeg_ber(lambda im, b=bits: stego.lsb_extract(im, bits=b), stego_img, payload, q)
        cap = row["capacity_bytes"]
        full = stego.lsb_embed(cover, rng.integers(0, 256, cap, dtype=np.uint8).tobytes(), bits=bits)
        row["full_psnr_db"] = round(stego.psnr(np.asarray(cover), np.asarray(full)), 2)
        results["lsb"]["bits_per_channel"].append(row)

    lsb1 = stego.lsb_embed(cover, payload, bits=1)

    # a full LSB plane is what a real payload looks like; the 1 KB note barely
    # touches the histogram, so measure both ends of the range
    full_payload = rng.integers(0, 256, stego.lsb_capacity(cover.size[::-1], 1), dtype=np.uint8).tobytes()
    full_img = stego.lsb_embed(cover, full_payload, bits=1)
    results["lsb"]["full_capacity"] = {
        "bytes": len(full_payload),
        "psnr_db": round(stego.psnr(np.asarray(cover), np.asarray(full_img)), 2),
        "ssim": round(stego.ssim(np.asarray(cover), np.asarray(full_img)), 4),
    }

    fill_levels = [0.25, 0.5, 0.75, 0.9, 1.0]
    attack = []
    for frac in fill_levels:
        n = max(1, int(stego.lsb_capacity(cover.size[::-1], 1) * frac))
        random_payload = rng.integers(0, 256, n, dtype=np.uint8).tobytes()
        attacked = stego.lsb_embed(cover, random_payload, bits=1)
        attack.append(
            {
                "fill": frac,
                "bytes": n,
                "p": float(f"{chi_square_p(np.asarray(attacked)):.3g}"),
            }
        )

    results["steganalysis"] = {
        "chi_square_p_cover": float(f"{chi_square_p(np.asarray(cover)):.3g}"),
        "fill_levels": attack,
        "note": "p near 1 means the LSB plane is indistinguishable from random: the signature the attack looks for.",
    }

    # ------------------------------------------------------------------- PVD
    t0 = time.perf_counter()
    pvd_img = stego.pvd_embed(cover, payload)
    pvd_ms = (time.perf_counter() - t0) * 1000
    pvd_gray = np.asarray(pvd_img)
    pvd_cap = stego.pvd_capacity(cover.size[::-1], gray_cover)
    pvd_full = stego.pvd_embed(cover, rng.integers(0, 256, pvd_cap, dtype=np.uint8).tobytes())
    results["pvd"] = {
        "capacity_bytes": pvd_cap,
        "full_psnr_db": round(stego.psnr(gray_cover, np.asarray(pvd_full)), 2),
        "psnr_db": round(stego.psnr(gray_cover, pvd_gray), 2),
        "ssim": round(stego.ssim(gray_cover, pvd_gray), 4),
        "embed_ms": round(pvd_ms, 1),
        "ber": {str(q): jpeg_ber(stego.pvd_extract, pvd_img, payload, q) for q in results["jpeg_qualities"]},
    }

    # ------------------------------------------------------------------- EMD
    t0 = time.perf_counter()
    emd_img = stego.emd_embed(cover, payload)
    emd_ms = (time.perf_counter() - t0) * 1000
    emd_gray = np.asarray(emd_img)
    emd_cap = stego.emd_capacity_bytes(cover.size[::-1])
    emd_full = stego.emd_embed(cover, rng.integers(0, 256, emd_cap, dtype=np.uint8).tobytes())
    results["emd"] = {
        "capacity_bytes": emd_cap,
        "full_psnr_db": round(stego.psnr(gray_cover, np.asarray(emd_full)), 2),
        "psnr_db": round(stego.psnr(gray_cover, emd_gray), 2),
        "ssim": round(stego.ssim(gray_cover, emd_gray), 4),
        "embed_ms": round(emd_ms, 1),
        "ber": {str(q): jpeg_ber(stego.emd_extract, emd_img, payload, q) for q in results["jpeg_qualities"]},
    }

    # ------------------------------------------------------------------- DCT
    t0 = time.perf_counter()
    dct_img = stego.dct_embed(cover, payload)
    dct_ms = (time.perf_counter() - t0) * 1000
    dct_gray = np.asarray(dct_img)
    dct_cap = stego.dct_capacity(cover.size[::-1])
    dct_full = stego.dct_embed(cover, rng.integers(0, 256, dct_cap, dtype=np.uint8).tobytes())
    results["dct"] = {
        "capacity_bytes": dct_cap,
        "full_psnr_db": round(stego.psnr(gray_cover, np.asarray(dct_full)), 2),
        "psnr_db": round(stego.psnr(gray_cover, dct_gray), 2),
        "ssim": round(stego.ssim(gray_cover, dct_gray), 4),
        "embed_ms": round(dct_ms, 1),
        "delta": 24.0,
        "ber": {str(q): jpeg_ber(stego.dct_extract, dct_img, payload, q) for q in results["jpeg_qualities"]},
    }

    # round-trip sanity: every method must recover the payload from the PNG
    checks = {
        "lsb": stego.lsb_extract(lsb1) == payload,
        "pvd": stego.pvd_extract(pvd_img) == payload,
        "emd": stego.emd_extract(emd_img) == payload,
        "dct": stego.dct_extract(dct_img) == payload,
    }
    if not all(checks.values()):
        raise SystemExit(f"round-trip failure: {checks}")

    with open(DATA + r"\measured.json", "w", encoding="utf-8") as fh:
        json.dump(results, fh, indent=2)
        fh.write("\n")

    print(json.dumps(results, indent=2)[:4000])
    print("round-trips:", checks)


if __name__ == "__main__":
    main()
