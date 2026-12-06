"""Static figures for the site, rendered from the same measured cover."""

from __future__ import annotations

import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from PIL import Image

import stego

ROOT = Path(__file__).resolve().parent
ASSETS = ROOT / "docs" / "assets"
DATA = ROOT / "docs" / "data"

BG = "#070a0f"
FG = "#e7eef7"
MUTED = "#8b9bb0"
ACCENT = "#35d0a5"
BLUE = "#3b9bff"
AMBER = "#ffb454"
VIOLET = "#a78bfa"

plt.rcParams.update(
    {
        "figure.facecolor": BG,
        "axes.facecolor": BG,
        "savefig.facecolor": BG,
        "text.color": FG,
        "axes.labelcolor": MUTED,
        "xtick.color": MUTED,
        "ytick.color": MUTED,
        "font.family": "DejaVu Sans",
        "font.size": 9,
        "axes.edgecolor": "#2a3a4d",
    }
)


def save(fig, name: str) -> None:
    fig.savefig(ASSETS / name, dpi=160, bbox_inches="tight", pad_inches=0.15)
    plt.close(fig)
    print("wrote", name)


def bitplanes(cover: Image.Image) -> None:
    gray = np.asarray(cover.convert("L"), dtype=np.uint8)
    fig, axes = plt.subplots(1, 4, figsize=(10, 2.9))
    panels = [("cover", gray, "gray")]
    for bit in range(3):
        panels.append((f"bit plane {bit}" + (" (LSB)" if bit == 0 else ""), ((gray >> bit) & 1) * 255, "gray"))
    for ax, (title, img, cmap) in zip(axes, panels):
        ax.imshow(img, cmap=cmap, vmin=0, vmax=255)
        ax.set_title(title, fontsize=9, color=FG, pad=6)
        ax.set_xticks([])
        ax.set_yticks([])
        for spine in ax.spines.values():
            spine.set_color("#2a3a4d")
    save(fig, "bitplanes.png")


def lsb_diff(cover: Image.Image, stego_img: Image.Image) -> None:
    a = np.asarray(cover.convert("RGB"), dtype=np.int16)
    b = np.asarray(stego_img.convert("RGB"), dtype=np.int16)
    diff = np.abs(a - b).max(axis=2).astype(np.float32)
    fig, axes = plt.subplots(1, 3, figsize=(10, 2.9))
    axes[0].imshow(np.asarray(cover))
    axes[0].set_title("cover", fontsize=9, pad=6)
    axes[1].imshow(np.asarray(stego_img))
    axes[1].set_title("stego · 115 KB hidden", fontsize=9, pad=6)
    im = axes[2].imshow(diff, cmap="magma", vmin=0, vmax=1)
    axes[2].set_title("pixels whose value changed (±1)", fontsize=9, pad=6)
    for ax in axes:
        ax.set_xticks([])
        ax.set_yticks([])
        for spine in ax.spines.values():
            spine.set_color("#2a3a4d")
    cb = fig.colorbar(im, ax=axes[2], fraction=0.046, pad=0.02)
    cb.ax.tick_params(labelsize=7, colors=MUTED)
    cb.outline.set_edgecolor("#2a3a4d")
    save(fig, "lsb_diff.png")


def pvd_ranges() -> None:
    labels = [f"{low}–{high}" for low, high, _ in stego.PVD_RANGES]
    bits = [b for _, _, b in stego.PVD_RANGES]
    fig, ax = plt.subplots(figsize=(6.4, 3.2))
    bars = ax.bar(labels, bits, color=[BLUE, BLUE, ACCENT, ACCENT, AMBER, AMBER], width=0.62)
    ax.set_ylabel("payload bits per pixel pair")
    ax.set_xlabel("|difference| range (Wu–Tsai table)")
    ax.set_ylim(0, 8)
    for bar, b in zip(bars, bits):
        ax.annotate(str(b), (bar.get_x() + bar.get_width() / 2, b), textcoords="offset points",
                    xytext=(0, 3), ha="center", fontsize=8, color=FG)
    ax.grid(axis="y", alpha=0.12, color="#2a3a4d")
    for spine in ("top", "right"):
        ax.spines[spine].set_visible(False)
    ax.set_title("flat regions carry 3 bits, high-contrast edges carry 7", fontsize=9, pad=8)
    save(fig, "pvd_ranges.png")


def attack_curve(data: dict) -> None:
    fills = [0.0] + [a["fill"] for a in data["steganalysis"]["fill_levels"]]
    pvals = [data["steganalysis"]["chi_square_p_cover"]] + [a["p"] for a in data["steganalysis"]["fill_levels"]]
    fig, ax = plt.subplots(figsize=(6.4, 3.2))
    xs = [f * 100 for f in fills]
    ax.plot(xs, pvals, color=ACCENT, lw=2, marker="o", ms=5, mfc=BG, mew=1.5)
    ax.set_xlabel("share of the LSB plane filled (%)")
    ax.set_ylabel("chi-square p-value")
    ax.set_ylim(-0.03, 1.05)
    ax.grid(alpha=0.12, color="#2a3a4d")
    for spine in ("top", "right"):
        ax.spines[spine].set_visible(False)
    ax.axhline(0.95, color=AMBER, lw=1, ls="--", alpha=0.7)
    ax.text(2, 0.965, "p > 0.95: LSB plane looks random", color=AMBER, fontsize=7.5, va="bottom")
    for x, p in zip(xs, pvals):
        label = "0" if p == 0 else ("1" if p == 1 else f"{p:.2g}")
        ax.annotate(label, (x, p), textcoords="offset points", xytext=(0, 8), ha="center", fontsize=7, color=MUTED)
    ax.set_title("the chi-square attack needs the plane to be full", fontsize=9, pad=8)
    save(fig, "attack.png")


def robustness(data: dict) -> None:
    qs = [int(q) for q in data["jpeg_qualities"]]
    fig, ax = plt.subplots(figsize=(6.4, 3.2))
    spatial = []
    for q in qs:
        entry = data["lsb"]["bits_per_channel"][0]["ber"][str(q)]
        spatial.append(0.5 if entry["lost"] else max(entry["ber"], 0.002))
    dct = []
    for q in qs:
        entry = data["dct"]["ber"][str(q)]
        dct.append(0.5 if entry["lost"] else max(entry["ber"], 0.002))

    ax.plot(qs, spatial, color=BLUE, ls="--", marker="o", ms=5, lw=1.8,
            label="LSB · PVD · EMD (spatial)")
    ax.plot(qs, dct, color=ACCENT, marker="o", ms=5, lw=2,
            label="DCT · QIM (transform)")
    ax.set_ylim(-0.03, 0.6)
    ax.set_xlabel("JPEG quality after embedding")
    ax.set_ylabel("bit error rate")
    ax.invert_xaxis()
    ax.grid(alpha=0.12, color="#2a3a4d")
    ax.legend(frameon=False, fontsize=8, loc="center right")
    for spine in ("top", "right"):
        ax.spines[spine].set_visible(False)
    ax.text(0.02, 0.06, "0.5 = header lost, payload unrecoverable", transform=ax.transAxes, color=MUTED, fontsize=7)
    ax.set_title("one JPEG round-trip is enough to erase a spatial payload", fontsize=9, pad=8)
    save(fig, "robustness.png")


def main() -> None:
    cover = Image.open(ASSETS / "cover_demo.jpg").convert("RGB")
    with open(DATA / "measured.json", encoding="utf-8") as fh:
        data = json.load(fh)
    payload = data["payload"]["text"].encode("utf-8")

    bitplanes(cover)
    rng = np.random.default_rng(7)
    full_payload = rng.integers(0, 256, stego.lsb_capacity(cover.size[::-1], 1), dtype=np.uint8).tobytes()
    lsb_diff(cover, stego.lsb_embed(cover, full_payload, bits=1))
    pvd_ranges()
    attack_curve(data)
    robustness(data)


if __name__ == "__main__":
    main()
