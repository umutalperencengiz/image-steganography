"""Reference implementations of four image-steganography methods.

Every method hides a length-prefixed payload (magic "STG1" + 32-bit length)
inside a cover image and can recover it exactly from the lossless stego PNG.

    lsb   - least-significant-bit substitution, 1-4 bits per RGB channel
    pvd   - pixel-value differencing with the Wu-Tsai range table
    emd   - exploiting modification direction, base-5 digits over pixel pairs
    dct   - quantisation index modulation of mid-frequency DCT coefficients

The same algorithms run in docs/static/demos.js so the browser demos and the
numbers in docs/data/measured.json describe one implementation, not two.
"""

from __future__ import annotations

import struct

import numpy as np
from PIL import Image
from scipy.fft import dctn, idctn

MAGIC = b"STG1"
HEADER = 8  # 4 magic bytes + 4 length bytes


# --------------------------------------------------------------------- helpers
def _payload_stream(payload: bytes) -> bytes:
    if len(payload) > 0xFFFFFFFF:
        raise ValueError("payload too large")
    return MAGIC + struct.pack(">I", len(payload)) + payload


def _bytes_to_bits(data: bytes) -> list[int]:
    return [(byte >> shift) & 1 for byte in data for shift in range(7, -1, -1)]


def _bits_to_bytes(bits: list[int]) -> bytes:
    out = bytearray()
    for i in range(0, len(bits) - 7, 8):
        value = 0
        for bit in bits[i : i + 8]:
            value = (value << 1) | bit
        out.append(value)
    return bytes(out)


def _finish(bits: list[int]) -> bytes | None:
    """Turn a bit stream into (header + payload), or None if the magic is bad."""
    raw = _bits_to_bytes(bits)
    if len(raw) < HEADER or raw[:4] != MAGIC:
        return None
    length = struct.unpack(">I", raw[4:8])[0]
    if len(raw) < HEADER + length:
        return None
    return raw[HEADER : HEADER + length]


def _read_payload(raw: bytes) -> bytes:
    if len(raw) < HEADER or raw[:4] != MAGIC:
        raise ValueError("no STG1 header found")
    length = struct.unpack(">I", raw[4:8])[0]
    return raw[HEADER : HEADER + length]


def _to_gray(img: Image.Image) -> np.ndarray:
    return np.asarray(img.convert("L"), dtype=np.uint8).copy()


def _to_rgb(img: Image.Image) -> np.ndarray:
    return np.asarray(img.convert("RGB"), dtype=np.uint8).copy()


# ------------------------------------------------------------------------- LSB
def lsb_capacity(shape: tuple[int, int], bits: int = 1) -> int:
    """Payload bytes that fit, after the 8-byte header."""
    return (shape[0] * shape[1] * 3 * bits) // 8 - HEADER


def lsb_embed(cover: Image.Image, payload: bytes, bits: int = 1) -> Image.Image:
    if bits < 1 or bits > 8:
        raise ValueError("bits per channel must be 1..8")
    arr = _to_rgb(cover)
    stream = _payload_stream(payload)
    capacity = lsb_capacity(arr.shape[:2], bits)
    if len(payload) > capacity:
        raise ValueError(f"payload {len(payload)} B exceeds capacity {capacity} B")

    need = len(stream) * 8
    flat = arr.reshape(-1)
    mask = (1 << bits) - 1
    pos = 0
    for idx in range(flat.size):
        if pos >= need:
            break
        value = 0
        for bit in range(bits):
            if pos < need and (stream[pos >> 3] >> (7 - (pos & 7))) & 1:
                value |= 1 << bit
            pos += 1
        flat[idx] = (flat[idx] & (0xFF ^ mask)) | value
    return Image.fromarray(arr, "RGB")


def lsb_extract(stego: Image.Image, bits: int = 1) -> bytes:
    arr = _to_rgb(stego).reshape(-1)
    bits_out: list[int] = []
    for value in arr:
        for bit in range(bits):
            bits_out.append((value >> bit) & 1)
        if len(bits_out) >= 8 and len(bits_out) % 8 == 0:
            if len(bits_out) >= 8 * HEADER:
                raw = _bits_to_bytes(bits_out[: 8 * HEADER])
                if raw[:4] != MAGIC:
                    raise ValueError("no STG1 header found")
                length = struct.unpack(">I", raw[4:8])[0]
                if len(bits_out) >= 8 * (HEADER + length):
                    break
    payload = _finish(bits_out)
    if payload is None:
        raise ValueError("payload incomplete or header damaged")
    return payload


# ------------------------------------------------------------------------- PVD
# Wu-Tsai range table: (lower, upper, bits)
PVD_RANGES = [(0, 7, 3), (8, 15, 3), (16, 31, 4), (32, 63, 5), (64, 127, 6), (128, 255, 7)]


def _pvd_range(diff: int) -> tuple[int, int, int]:
    for low, high, bits in PVD_RANGES:
        if low <= diff <= high:
            return low, high, bits
    return PVD_RANGES[-1]


def pvd_embed(cover: Image.Image, payload: bytes) -> Image.Image:
    gray = _to_gray(cover)
    h, w = gray.shape
    flat = gray.reshape(-1).astype(np.int32)
    stream = _payload_stream(payload)
    bits = _bytes_to_bits(stream)

    pos = 0
    for pair in range(0, flat.size - 1, 2):
        if pos >= len(bits):
            break
        p1, p2 = int(flat[pair]), int(flat[pair + 1])
        low, high, k = _pvd_range(abs(p2 - p1))
        chunk = bits[pos : pos + k]
        while len(chunk) < k:
            chunk.append(0)
        value = 0
        for bit in chunk:
            value = (value << 1) | bit
        pos += k

        target = low + value  # stays inside [low, high]
        # shift the pair's brightness so |p2'-p1'| == target and both stay 8-bit
        start = int(round((p1 + p2 - target) / 2))
        start = max(0, min(255 - target, start))
        flat[pair] = start
        flat[pair + 1] = start + target

    return Image.fromarray(flat.reshape(h, w).astype(np.uint8), "L")


def pvd_extract(stego: Image.Image) -> bytes:
    flat = _to_gray(stego).reshape(-1).astype(np.int32)
    bits: list[int] = []
    for pair in range(0, flat.size - 1, 2):
        low, high, k = _pvd_range(abs(int(flat[pair + 1]) - int(flat[pair])))
        value = abs(int(flat[pair + 1]) - int(flat[pair])) - low
        for shift in range(k - 1, -1, -1):
            bits.append((value >> shift) & 1)
        if len(bits) >= 8 * HEADER:
            raw = _bits_to_bytes(bits[: 8 * HEADER])
            if raw[:4] != MAGIC:
                raise ValueError("no STG1 header found")
            length = struct.unpack(">I", raw[4:8])[0]
            if len(bits) >= 8 * (HEADER + length):
                break
    payload = _finish(bits)
    if payload is None:
        raise ValueError("payload incomplete or header damaged")
    return payload


def pvd_capacity(shape: tuple[int, int], image: np.ndarray | None = None) -> int:
    """Data-dependent capacity: sum the range bits of every non-overlapping pair."""
    if image is None:
        return 0
    flat = image.reshape(-1).astype(np.int32)
    total = 0
    for pair in range(0, flat.size - 1, 2):
        total += _pvd_range(abs(int(flat[pair + 1]) - int(flat[pair])))[2]
    return total // 8 - HEADER


# ------------------------------------------------------------------------- EMD
def _emd_change(p1: int, p2: int, digit: int) -> tuple[int, int]:
    """Return new pixel values for one base-5 digit, changing at most one by 1
    when possible (larger jumps only at the 0/255 boundary)."""
    f = (p1 + 2 * p2) % 5
    delta = (digit - f) % 5
    if delta == 0:
        return p1, p2

    best = None
    for change in range(-4, 5):
        if change % 5 == delta and 0 <= p1 + change <= 255:
            candidate = (abs(change), 0, change)
            if best is None or candidate < best:
                best = candidate
    for change in range(-4, 5):
        if (2 * change) % 5 == delta and 0 <= p2 + change <= 255:
            candidate = (abs(change), 1, change)
            if best is None or candidate < best:
                best = candidate
    if best is None:
        return p1, p2
    _, which, change = best
    if which == 0:
        return p1 + change, p2
    return p1, p2 + change


def _bytes_to_digits(data: bytes) -> list[int]:
    digits: list[int] = []
    for byte in data:
        digits.extend([byte // 125, (byte // 25) % 5, (byte // 5) % 5, byte % 5])
    return digits


def _digits_to_bytes(digits: list[int]) -> bytes:
    out = bytearray()
    for i in range(0, len(digits) - 3, 4):
        value = digits[i] * 125 + digits[i + 1] * 25 + digits[i + 2] * 5 + digits[i + 3]
        if value > 255:
            return bytes(out)  # corrupted stream
        out.append(value)
    return bytes(out)


def emd_capacity_bytes(shape: tuple[int, int]) -> int:
    pairs = (shape[0] * shape[1]) // 2
    return pairs // 4 - HEADER  # 4 base-5 digits per byte


def emd_embed(cover: Image.Image, payload: bytes) -> Image.Image:
    gray = _to_gray(cover)
    h, w = gray.shape
    flat = gray.reshape(-1).astype(np.int32)
    digits = _bytes_to_digits(_payload_stream(payload))
    for i, digit in enumerate(digits):
        pair = 2 * i
        if pair + 1 >= flat.size:
            raise ValueError("payload exceeds EMD capacity")
        flat[pair], flat[pair + 1] = _emd_change(int(flat[pair]), int(flat[pair + 1]), digit)
    return Image.fromarray(flat.reshape(h, w).astype(np.uint8), "L")


def emd_extract(stego: Image.Image) -> bytes:
    flat = _to_gray(stego).reshape(-1).astype(np.int32)
    digits = [
        (int(flat[pair]) + 2 * int(flat[pair + 1])) % 5
        for pair in range(0, flat.size - 1, 2)
    ]
    raw = _digits_to_bytes(digits)
    return _read_payload(raw)


# ------------------------------------------------------------------------- DCT
DCT_POSITIONS = ((4, 1), (3, 2), (2, 3))


def dct_capacity(shape: tuple[int, int], positions: int = len(DCT_POSITIONS)) -> int:
    blocks = (shape[0] // 8) * (shape[1] // 8)
    return blocks * positions // 8 - HEADER


def dct_embed(cover: Image.Image, payload: bytes, delta: float = 24.0) -> Image.Image:
    gray = _to_gray(cover).astype(np.float64)
    h, w = gray.shape
    stream = _payload_stream(payload)
    bits = _bytes_to_bits(stream)
    capacity_bits = (h // 8) * (w // 8) * len(DCT_POSITIONS)
    if len(bits) > capacity_bits:
        raise ValueError("payload exceeds DCT capacity")

    pos = 0
    for by in range(0, h - 7, 8):
        for bx in range(0, w - 7, 8):
            if pos >= len(bits):
                break
            block = gray[by : by + 8, bx : bx + 8]
            coeff = dctn(block, norm="ortho")
            for u, v in DCT_POSITIONS:
                if pos >= len(bits):
                    break
                bit = bits[pos]
                pos += 1
                level = round(coeff[u, v] / delta)
                coeff[u, v] = level * delta + (delta / 4 if bit else -delta / 4)
            gray[by : by + 8, bx : bx + 8] = np.clip(
                np.round(idctn(coeff, norm="ortho")), 0, 255
            )
        if pos >= len(bits):
            break
    return Image.fromarray(gray.astype(np.uint8), "L")


def dct_extract(stego: Image.Image, delta: float = 24.0) -> bytes:
    gray = _to_gray(stego).astype(np.float64)
    h, w = gray.shape
    bits: list[int] = []
    for by in range(0, h - 7, 8):
        for bx in range(0, w - 7, 8):
            coeff = dctn(gray[by : by + 8, bx : bx + 8], norm="ortho")
            for u, v in DCT_POSITIONS:
                c = coeff[u, v]
                level = round(c / delta)
                residual = c - level * delta
                bits.append(1 if residual > 0 else 0)
    payload = _finish(bits)
    if payload is None:
        raise ValueError("payload incomplete or header damaged")
    return payload


# --------------------------------------------------------------------- metrics
def psnr(a: np.ndarray, b: np.ndarray) -> float:
    a = a.astype(np.float64)
    b = b.astype(np.float64)
    mse = float(np.mean((a - b) ** 2))
    return 99.0 if mse == 0 else 10.0 * np.log10(255.0**2 / mse)


def ssim(a: np.ndarray, b: np.ndarray) -> float:
    from skimage.metrics import structural_similarity

    if a.ndim == 3:
        return float(structural_similarity(a, b, channel_axis=2, data_range=255))
    return float(structural_similarity(a, b, data_range=255))


def bit_error_rate(recovered: bytes, payload: bytes) -> float:
    if recovered == payload:
        return 0.0
    length = max(len(payload), len(recovered), 1)
    errors = sum(
        bin((payload[i] if i < len(payload) else 0) ^ (recovered[i] if i < len(recovered) else 0)).count("1")
        for i in range(length)
    )
    return errors / (8 * length)
