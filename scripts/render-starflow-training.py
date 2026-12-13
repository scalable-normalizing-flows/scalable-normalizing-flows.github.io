"""Render the STARFlow training diagram and its active-frame WebP poster.

Run python scripts/render-starflow-training.py from any directory. Requirements:
Python 3.10+, Pillow, Matplotlib, TeX (latex, dvipng, bm, type1cm), and FFmpeg
with libx264 on PATH. The assets use the native drawing and typography of the
STARFlow Policy sampling renderer at revision 1e2936717cac406cc4762c7afe98b9a0cf7bd4ac.
Frames are drawn entirely from code. No external graphic assets are required.
"""

import argparse
import math
import os
import subprocess
from concurrent.futures import ProcessPoolExecutor
from collections import deque
from functools import lru_cache
from pathlib import Path
from sysconfig import get_paths

from PIL import Image, ImageColor, ImageDraw, ImageFont
from matplotlib import rc_context
from matplotlib.texmanager import TexManager

W, H = 1064, 520
SCALE, OUTPUT_SCALE, MATH_SIZE, FPS = 4, 2, 26, 60
WHITE, INK, SECONDARY = "#ffffff", "#1d1d1f", "#65656b"
SURFACE, RULE, SLOT = "#f5f5f7", "#dedee3", "#c9c9cf"
BLUE, BLUE_TINT, TEAL = "#0066cc", "#eaf3fc", "#096c62"
NAVY, SAGE, LAVENDER = "#293d53", "#b9dcd3", "#cbc9df"
REST, SOURCE, ACTIVE = (SURFACE, INK), (BLUE_TINT, BLUE), (BLUE, WHITE)
LEFT, COLUMNS, PITCH, SIDEBAR = 23, (394, 456, 518, 580), 62, 685
BOS = COLUMNS[0] - PITCH
REVERSE_BOS = COLUMNS[-1] + PITCH
WORLD = (0, 280, 560, 840)
SYMBOLS = ("z", "u", "v", r"\tilde{x}")
COLORS = (NAVY, SAGE, LAVENDER)
BLOCK_LABELS = ("Deep Transformer", "First shallow block", "Final shallow block")
CONTEXT = (r"c_1,c_2,\;\bm{u}_{<i}", r"\bm{v}_{>i}", r"\tilde{\bm{x}}_{<i}")
DEFAULT_OUTPUT = Path(__file__).resolve().parents[1] / "assets/img/portal"


def px(*values):
    return tuple(round(v * SCALE) for v in values)


def clamp(t):
    return max(0, min(t, 1))


def ease(t):
    """A fade or short move that starts and stops at rest."""
    t = clamp(t)
    return t * t * (3 - 2 * t)


def between(a, b, t):
    return a + (b - a) * t


def tint(a, b, t):
    a, b = ImageColor.getrgb(a), ImageColor.getrgb(b)
    return "#" + "".join(f"{round(between(x, y, clamp(t))):02x}" for x, y in zip(a, b))


def blend(a, b, t):
    return tuple(tint(x, y, t) for x, y in zip(a, b))


def faded(style, opacity):
    return blend((WHITE, WHITE), style, opacity)


def font(size, face="regular"):
    return typeface(round(size * SCALE), face)


@lru_cache(None)
def typeface(pixels, face):
    indices = {"regular": 0, "medium": 10}
    fallback = "DejaVuSans.ttf"
    primary = "/System/Library/Fonts/HelveticaNeue.ttc"
    bundled = Path(get_paths()["purelib"]) / "matplotlib/mpl-data/fonts/ttf" / fallback
    for path, index in ((primary, indices[face]), (fallback, 0), (str(bundled), 0)):
        try:
            return ImageFont.truetype(path, pixels, index=index)
        except OSError:
            continue
    raise RuntimeError("Helvetica Neue or the DejaVu Sans family is required.")


@lru_cache(None)
def math_mask(source):
    # TeX places the scripts and accents. Cache the alpha mask so color and
    # opacity can change independently each frame, even on a moving blue token.
    with rc_context(
        {
            "font.family": "serif",
            "font.serif": ["Computer Modern Roman"],
            "text.latex.preamble": r"\usepackage{bm}" if r"\bm" in source else "",
        }
    ):
        path = TexManager.make_png(f"${source}$", MATH_SIZE, dpi=round(72.27 * SCALE))
    with Image.open(path) as glyph:
        return glyph.convert("RGBA").getchannel("A")


class Stage:
    def __init__(self, offset):
        self.offset = offset
        self.image = Image.new("RGB", px(W, H), WHITE)
        self.draw = ImageDraw.Draw(self.image)

    def text(self, x, y, value, size, color=INK, face="regular", anchor="lm"):
        self.draw.text(
            px(x, y - self.offset),
            value,
            font=font(size, face),
            fill=color,
            anchor=anchor,
        )

    def rect(self, left, top, right, bottom, color, radius=0, outline=None, width=1):
        self.draw.rounded_rectangle(
            px(left, top - self.offset, right, bottom - self.offset),
            radius=round(radius * SCALE),
            fill=color,
            outline=outline,
            width=max(1, round(width * SCALE)),
        )

    def arrow(self, x, tail, tip, color, weight=2.5, head=(12, 12)):
        """Draw a vertical arrow: a round-capped stem into a solid, swept-back head."""
        reach = abs(tip - tail)
        if not reach:
            return
        way = 1 if tip > tail else -1
        # An arrow still growing out of its tail keeps the head's proportions.
        width, depth = (v * min(1, reach / (1.6 * head[1])) * SCALE for v in head)
        x, tail, tip = (
            x * SCALE,
            (tail - self.offset) * SCALE,
            (tip - self.offset) * SCALE,
        )
        r, corner = weight / 2 * SCALE, 0.7 * SCALE
        base, notch = tip - way * depth, 0.28 * depth
        if reach * SCALE > depth + r:
            start, end = sorted((tail + way * r, base + way * notch))
            self.draw.rectangle((x - r, start, x + r, end), color)
            self.draw.ellipse(
                (
                    x - r,
                    min(tail, tail + 2 * way * r),
                    x + r,
                    max(tail, tail + 2 * way * r),
                ),
                color,
            )
        # Soften the head's corners: draw it inset toward its incenter by the
        # corner radius, then thicken the outline back out to the full size.
        side = (width**2 / 4 + depth**2) ** 0.5
        inradius = width * depth / (width + 2 * side)
        keep = max(0, 1 - corner / inradius)
        point, left, right = (
            (x + dx * keep, base + way * (inradius + dy * keep))
            for dx, dy in (
                (0, depth - inradius),
                (-width / 2, -inradius),
                (width / 2, -inradius),
            )
        )
        outline = [point, left, (x, left[1] + way * notch), right]
        self.draw.polygon(outline, color)
        self.draw.line(outline + outline[:1], color, round(2 * corner))
        for cx, cy in outline:
            self.draw.ellipse(
                (cx - corner, cy - corner, cx + corner, cy + corner), color
            )

    def math(self, x, y, source, color=INK, anchor="center"):
        mask = math_mask(source)
        left, center_y = px(x, y - self.offset)
        if anchor == "center":
            left -= mask.width // 2
        elif anchor == "right":
            left -= mask.width
        self.image.paste(color, (left, center_y - mask.height // 2), mask)

    def variable(self, x, y, name, index, color=INK):
        self.math(x, y, f"{name}_{{{index}}}", color)

    def token(self, x, y, name, index, style=REST, scale=1, halo=False, opacity=1):
        fill, ink = faded(style, opacity)
        width, height = 56 * scale, 43 * scale
        if halo:
            self.rect(
                x - width / 2 - 2,
                y - height / 2 - 2,
                x + width / 2 + 2,
                y + height / 2 + 2,
                WHITE,
                10,
            )
        self.rect(
            x - width / 2,
            y - height / 2,
            x + width / 2,
            y + height / 2,
            fill,
            8 * scale,
        )
        self.variable(x, y - 1, name, index, ink)

    def empty(self, x, y, color=SLOT):
        self.rect(x - 18, y + 12, x + 18, y + 14, color, 1)


def panel_heading(s, y, label):
    s.text(SIDEBAR, y, label, 29, INK, "medium")


def opening(p):
    s = Stage(0)
    s.text(LEFT, 91, "Training data", 25, INK, "medium")
    s.text(LEFT, 198, "Small noise", 25, INK, "medium")
    s.text(LEFT, 379, "Smoothed data", 25, INK, "medium")
    for i, x in enumerate(COLUMNS, 1):
        s.token(x, 91, "x", i)
        s.math(x, 198, rf"\eta\epsilon_{{{i}}}", BLUE)
        s.empty(x, 379)
    panel_heading(s, 90, "Gaussian smoothing")
    s.math(SIDEBAR, 165, r"\bm{x}+\eta\bm{\epsilon}=\tilde{\bm{x}}", INK, "left")
    s.math(SIDEBAR, 248, r"\bm{\epsilon}\sim\mathcal{N}(0,I)", SECONDARY, "left")
    s.text(SIDEBAR, 305, "Small noise scale", 23, SECONDARY, "medium")
    s.math(SIDEBAR + 221, 305, r"\eta", BLUE)
    feed = ease((p - 0.12) / 0.29)
    if 0 < feed < 1:
        for i, x in enumerate(COLUMNS, 1):
            s.variable(
                x,
                between(115, 240, feed),
                "x",
                i,
                tint(WHITE, BLUE, math.sin(math.pi * feed)),
            )
    emit = ease((p - 0.36) / 0.18)
    land = ease((p - 0.55) / 0.29)
    if emit:
        for i, x in enumerate(COLUMNS, 1):
            s.token(x, between(260, 379, land), SYMBOLS[3], i, ACTIVE, opacity=emit)
    return s.image


def row(s, row_index, y, style=REST, empty=False, prefix=1):
    if not -45 < y < H + 45:
        return
    if row_index == 0:
        s.text(LEFT, y, "Base noise", 25, INK, "medium")
    elif row_index == 1 and prefix:
        ink = tint(WHITE, INK, prefix)
        s.text(LEFT, y - 13, "Conditioning", 23, ink, "medium")
        s.text(LEFT, y + 13, "prefix", 23, ink, "medium")
        for i in (1, 2):
            s.token(BOS - (3 - i) * PITCH, y, "c", i, opacity=prefix)
    elif row_index == 3:
        s.text(LEFT, y, "Smoothed data", 25, INK, "medium")
    if row_index and prefix:
        bx = REVERSE_BOS if row_index == 2 else BOS
        s.rect(bx - 27, y - 21.5, bx + 27, y + 21.5, tint(WHITE, SURFACE, prefix), 8)
        s.text(bx, y, "BOS", 19, tint(WHITE, SECONDARY, prefix), "medium", "mm")
    for i, x in enumerate(COLUMNS, 1):
        if empty:
            s.empty(x, y)
        else:
            s.token(x, y, SYMBOLS[row_index], i, style)


def positions(block, pan=0, overview=0):
    # Move the previous output row into the next block's input position.
    # Compress the whole stack after the last block, keeping every token full size.
    ys = [w - WORLD[block + 1] + 379 + 280 * pan for w in WORLD]
    return [between(y, 48 + 126 * k, overview) for k, y in enumerate(ys)]


def backbone(s, layer, y, overview=0, opacity=1):
    h = between(72 if layer == 0 else 48, 37 if layer == 0 else 31, overview)
    if not -h < y < H + h:
        return
    left = LEFT if layer == 0 else BOS - 35
    s.rect(left, y - h / 2, 663, y + h / 2, tint(WHITE, COLORS[layer], opacity), 8)
    s.text(
        (left + 663) / 2,
        y,
        BLOCK_LABELS[layer],
        between(26, 22, overview),
        tint(WHITE, WHITE if layer == 0 else NAVY, opacity),
        "medium",
        "mm",
    )


def stage_info(s, block):
    panel_heading(s, 87, "Parallel encoding")
    sig_in, sig_out = SYMBOLS[block + 1], SYMBOLS[block]
    equation = rf"{sig_out}_i=\displaystyle\frac{{{sig_in}_i-\mu_i}}{{\sigma_i}}"
    s.math(SIDEBAR, 165, equation, INK, "left")
    s.text(SIDEBAR, 249, "Causal context", 24, SECONDARY, "medium")
    s.math(SIDEBAR, 290, CONTEXT[block], INK, "left")
    s.text(SIDEBAR, 375, "Log-determinant", 24, SECONDARY, "medium")
    s.math(
        SIDEBAR,
        431,
        rf"\ell_{block+1}=-\sum_{{i,d}}\log\sigma_{{{block+1},i,d}}",
        TEAL,
        "left",
    )


def summary_info(s):
    panel_heading(s, 80, "Exact log likelihood")
    s.math(
        SIDEBAR, 153, r"\log p_{\theta,\eta}(\tilde{\bm{x}}\mid c_1,c_2)", INK, "left"
    )
    s.math(SIDEBAR, 220, r"=\log\mathcal{N}(\bm{z};0,I)", INK, "left")
    s.math(SIDEBAR + 15, 279, r"+\,\ell_3+\ell_2+\ell_1", TEAL, "left")
    s.text(SIDEBAR, 376, "Maximize over", 24, SECONDARY, "medium")
    s.text(SIDEBAR, 408, "the training data.", 24, SECONDARY, "medium")


def pass_pose(block, progress=1, pan=0, overview=0):
    s = Stage(0)
    ys = positions(block, pan, overview)
    for k in range(3):
        if k <= block or overview:
            opacity = 1 - ease((pan - 0.74) / 0.24) if k == block else 1
            backbone(s, k, (ys[k] + ys[k + 1]) / 2, overview, opacity)
    # An unseen output above the camera is never pre-populated during a pan.
    # The active input prefix is kept fixed while the four data positions move.
    arrived = progress >= 0.90
    for k, y in enumerate(ys):
        prefix = 1 if k > block or overview else pan if k == block else 0
        row(s, k, y, empty=k < block or (k == block and not arrived), prefix=prefix)
    if progress < 1:
        input_y, out_y = ys[block + 1], ys[block]
        center = (input_y + out_y) / 2
        feed = ease((progress - 0.08) / 0.28)
        if 0 < feed < 1:
            for i, x in enumerate(COLUMNS, 1):
                s.arrow(
                    x,
                    input_y - 28,
                    between(input_y - 28, center + 40, feed),
                    BLUE,
                    2.5,
                    (11, 11),
                )
                s.token(
                    x,
                    input_y,
                    SYMBOLS[block + 1],
                    i,
                    blend(REST, SOURCE, math.sin(math.pi * feed)),
                )
        # Every inverse and every destination chip moves on the exact same clock.
        emit = ease((progress - 0.34) / 0.15)
        rise = ease((progress - 0.50) / 0.34)
        cool = ease((progress - 0.82) / 0.18)
        if emit:
            for i, x in enumerate(COLUMNS, 1):
                s.token(
                    x,
                    between(center - 44, out_y, rise),
                    SYMBOLS[block],
                    i,
                    blend(ACTIVE, REST, cool),
                    opacity=emit,
                )
    if overview == 1:
        summary_info(s)
    elif not pan and not overview:
        stage_info(s, block)
    else:
        # Cross-fade only the explanatory copy, keeping the physical camera move continuous.
        old, new = Stage(0), Stage(0)
        stage_info(old, block)
        if overview:
            summary_info(new)
        else:
            stage_info(new, block - 1)
        box = (round((SIDEBAR - 5) * SCALE), 0, W * SCALE, H * SCALE)
        mixed = Image.blend(old.image.crop(box), new.image.crop(box), pan or overview)
        s.image.paste(mixed, box[:2])
    return s.image


INTRO, CROSS, BEAT, PAN, OVERVIEW, HOLD, RESET = 168, 33, 165, 40, 48, 165, 39
FRAME_COUNT = INTRO + CROSS + 3 * BEAT + 2 * PAN + OVERVIEW + HOLD + RESET
POSTER_FRAME = round(INTRO * 0.95)


def render(frame):
    if frame < INTRO:
        return opening(frame / INTRO)
    frame -= INTRO
    if frame < CROSS:
        return Image.blend(opening(1), pass_pose(2, 0), ease(frame / CROSS))
    frame -= CROSS
    for block in (2, 1, 0):
        if frame < BEAT:
            return pass_pose(block, frame / BEAT)
        frame -= BEAT
        if block:
            if frame < PAN:
                return pass_pose(block, pan=ease(frame / PAN))
            frame -= PAN
    if frame < OVERVIEW:
        return pass_pose(0, overview=ease(frame / OVERVIEW))
    frame -= OVERVIEW
    if frame < HOLD:
        return pass_pose(0, overview=1)
    return Image.blend(
        pass_pose(0, overview=1), opening(0), ease((frame - HOLD) / RESET)
    )


def video_frame(index):
    return render(index).reduce(SCALE // OUTPUT_SCALE).tobytes()


def export(output, workers, poster_only):
    output.mkdir(parents=True, exist_ok=True)
    render(POSTER_FRAME).reduce(SCALE // OUTPUT_SCALE).save(
        output / "starflow-training.webp", lossless=True, method=6
    )
    if poster_only:
        return
    # Warm TeX's on-disk cache before worker processes make any simultaneous requests.
    for frame in range(0, FRAME_COUNT, 15):
        render(frame)
    name = output / "starflow-training.mp4"
    command = [
        "ffmpeg",
        "-y",
        "-loglevel",
        "error",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgb24",
        "-s:v",
        f"{W*OUTPUT_SCALE}x{H*OUTPUT_SCALE}",
        "-r",
        str(FPS),
        "-i",
        "-",
        "-vf",
        "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,"
        "setparams=color_primaries=bt709:color_trc=iec61966-2-1:colorspace=bt709:range=tv",
        "-c:v",
        "libx264",
        "-preset",
        "slow",
        "-crf",
        "20",
        "-tune",
        "animation",
        "-refs",
        "1",
        "-bf",
        "0",
        "-g",
        str(FPS),
        "-movflags",
        "+faststart",
        str(name),
    ]
    with ProcessPoolExecutor(max_workers=workers) as pool:
        with subprocess.Popen(command, stdin=subprocess.PIPE) as encoder:
            queue = deque()
            for index in range(FRAME_COUNT):
                queue.append(pool.submit(video_frame, index))
                if len(queue) >= 2 * workers:
                    encoder.stdin.write(queue.popleft().result())
            while queue:
                encoder.stdin.write(queue.popleft().result())
            encoder.stdin.close()
            if encoder.wait():
                raise RuntimeError("FFmpeg could not encode the training animation.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument("--workers", type=int, default=min(8, os.cpu_count() or 1))
    parser.add_argument("--poster-only", action="store_true")
    args = parser.parse_args()
    if args.workers < 1:
        parser.error("--workers must be positive")
    export(args.output, args.workers, args.poster_only)
