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
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from sysconfig import get_paths

from PIL import Image, ImageColor, ImageDraw, ImageFont
from matplotlib import rc_context
from matplotlib.texmanager import TexManager

W, H = 1064, 520
SCALE, OUTPUT_SCALE, MATH_SIZE, FPS = 4, 2, 26, 60
WHITE, INK, SECONDARY = "#ffffff", "#1d1d1f", "#65656b"
SURFACE, SLOT = "#f5f5f7", "#c9c9cf"
BLUE, BLUE_TINT, TEAL = "#0066cc", "#eaf3fc", "#096c62"
NAVY, SAGE, LAVENDER = "#293d53", "#b9dcd3", "#cbc9df"
REST, SOURCE, ACTIVE = (SURFACE, INK), (BLUE_TINT, BLUE), (BLUE, WHITE)
LEFT, RIGHT = 22, 738
COLUMNS = (395, 456, 517, 578)
PITCH = COLUMNS[1] - COLUMNS[0]
BOS = COLUMNS[0] - PITCH
REVERSE_BOS = COLUMNS[-1] + PITCH
SHALLOW_LEFT, NOTE = BOS - 34, 699
SYMBOLS = ("z", "u", "v", r"\tilde{x}")
COLORS = (NAVY, SAGE, LAVENDER)
DEFAULT_OUTPUT = Path(__file__).resolve().parents[1] / "assets/img/portal"


def px(*values):
    return tuple(round(v * SCALE) for v in values)


def clamp(t):
    return max(0, min(t, 1))


def ease(t):
    """A fade or short move that starts and stops at rest."""
    t = clamp(t)
    return t * t * (3 - 2 * t)


def glide(t):
    """Match the sampling animation's camera motion and settling time."""
    t = clamp(t) * 9
    return (1 - (1 + t + t * t / 2) * math.exp(-t)) / (1 - 50.5 * math.exp(-9))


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
    def __init__(self):
        self.image = Image.new("RGB", px(W, H), WHITE)
        self.draw = ImageDraw.Draw(self.image)

    def text(self, x, y, value, size, color=INK, face="regular", anchor="lm"):
        self.draw.text(
            px(x, y),
            value,
            font=font(size, face),
            fill=color,
            anchor=anchor,
        )

    def rect(self, left, top, right, bottom, color, radius=0):
        self.draw.rounded_rectangle(
            px(left, top, right, bottom),
            radius=round(radius * SCALE),
            fill=color,
        )

    def arrow(self, x, tail, tip, color, weight=2.5, head=(12, 12)):
        """Draw a vertical arrow: a round-capped stem into a solid, swept-back head."""
        reach = abs(tip - tail)
        if not reach:
            return
        way = 1 if tip > tail else -1
        # An arrow still growing out of its tail keeps the head's proportions.
        width, depth = (v * min(1, reach / (1.6 * head[1])) * SCALE for v in head)
        x, tail, tip = x * SCALE, tail * SCALE, tip * SCALE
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
        left, center_y = px(x, y)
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


@dataclass(frozen=True)
class Layout:
    rows: tuple  # z, u, v, noisy data
    tops: tuple  # deep, sage, lavender
    heights: tuple

    def move_to(self, target, t):
        def lerp(source, destination):
            return tuple(between(a, b, t) for a, b in zip(source, destination))

        return Layout(
            lerp(self.rows, target.rows),
            lerp(self.tops, target.tops),
            lerp(self.heights, target.heights),
        )


# The full stack stays on screen, even during a focus change. The compact
# pose, chip centers, bar widths and focused bar heights match the decoder.
COMPACT = Layout((25, 127, 231, 316), (52, 185, 265), (30, 20, 18))
FOCUS = (
    Layout((25, 338, 416, 490), (107, 368, 443), (188, 20, 18)),
    Layout((31, 207, 387, 473), (62, 300, 421), (91, 32, 18)),
    Layout((25, 127, 231, 455), (52, 185, 352), (30, 20, 27)),
)
AFFINE_Y = (73, 261, 291)
OBJECTIVE_Y = 426
BASE_DENSITY = r"\log\mathcal{N}(\bm{z};0,I)"
NOISY_INPUT = r"\tilde{\bm{x}}=\bm{x}+\eta\bm{\epsilon}"
LOG_DET = r"\log|\det J_b|"
BLOCK_LOG_DETS = tuple(
    rf"\log|\det J_{{{source}\to {target}}}|"
    for source, target in zip(SYMBOLS[1:], SYMBOLS)
)


def chip_row(s, y, symbol, style, **settings):
    for i, x in enumerate(COLUMNS, 1):
        s.token(x, y, symbol, i, style, **settings)


def start_chip(s, x, y, glow):
    fill, ink = blend((SURFACE, SECONDARY), SOURCE, glow)
    s.rect(x - 27, y - 21.5, x + 27, y + 21.5, fill, 8)
    s.text(x, y, "BOS", 19, ink, "medium", "mm")


def causal_arrow(s, y, rightward, ink):
    """Read left to right (or right to left), just as during decoding."""
    tail, tip = (642, 713) if rightward else (713, 642)
    step = 1 if rightward else -1
    base = tip - 14 * step
    left, right = sorted((tail, base + 5 * step))
    s.rect(left, y - 1.75, right, y + 1.75, ink, 1.75)
    head = [px(tip, y), px(base, y - 6.5), px(base + 3 * step, y), px(base, y + 6.5)]
    s.draw.polygon(head, fill=ink)


def log_change(s, layout, block, opacity=1, detail=0):
    # Encoding divides by sigma, so the log of the diagonal contributes -log(sigma).
    label = BLOCK_LOG_DETS[block]
    y = layout.rows[block + 1]
    s.math(NOTE, y, label, tint(WHITE, TEAL, opacity), "left")
    if detail:
        rhs_x = NOTE + math_mask(label).width / SCALE + 7
        s.math(
            rhs_x, y, r"=-\sum_{i,d}\log\sigma_{i,d}", tint(WHITE, INK, detail), "left"
        )


def stack(s, layout, filled_from, glow=0, reading=0, last_detail=0):
    for block, color in enumerate(COLORS):
        top, height = layout.tops[block], layout.heights[block]
        left = SHALLOW_LEFT if block else LEFT
        s.rect(left, top, RIGHT, top + height, color, 7 if block else 8)
        causal_arrow(s, top + height / 2, block != 1, NAVY if block else WHITE)
        if block == 0:
            size = between(23, 30, clamp((height - 30) / 61))
            s.text(
                (LEFT + RIGHT) / 2,
                top + height / 2,
                "Deep Transformer",
                size,
                WHITE,
                "medium",
                "mm",
            )

    z, u, _, noisy = layout.rows
    s.text(LEFT, z, "Gaussian base", 24, INK, "medium")
    s.math(202, z, r"p_0=\mathcal{N}(0,I)", SECONDARY, "left")
    s.text(LEFT, u - 13, "Conditioning", 23, INK, "medium")
    s.text(LEFT, u + 13, "prefix", 23, INK, "medium")
    for i in (1, 2):
        s.token(BOS - (3 - i) * PITCH, u, "c", i)
    s.text(LEFT, noisy, "Noisy data", 24, INK, "medium")

    for row, y in enumerate(layout.rows):
        if row:
            start_chip(
                s,
                REVERSE_BOS if row == 2 else BOS,
                y,
                reading if row == filled_from else 0,
            )
        if row < filled_from:
            for x in COLUMNS:
                s.empty(x, y)
        elif row == 0:
            for i, x in enumerate(COLUMNS, 1):
                s.variable(x, y, "z", i, tint(SECONDARY, BLUE, glow))
        else:
            style = REST
            if row == filled_from:
                style = blend(blend(REST, SOURCE, reading), ACTIVE, glow)
            chip_row(s, y, SYMBOLS[row], style)

    # Each completed encoding block keeps its contribution beside its input row.
    for block in range(filled_from, len(COLORS)):
        log_change(s, layout, block, detail=last_detail if block == filled_from else 0)


def add_noise(s, t):
    stack(s, COMPACT, 4)
    noisy_y = COMPACT.rows[3]
    # Introduce the noise once, as a vector. The same equation then settles
    # beside the noisy sequence as its four positions become visible together.
    center = (COLUMNS[0] + COLUMNS[-1]) / 2
    start_x = center - math_mask(NOISY_INPUT).width / (2 * SCALE)
    move = glide((t - 0.30) / 0.50)
    s.math(
        between(start_x, NOTE, move),
        between(393, noisy_y, move),
        NOISY_INPUT,
        INK,
        "left",
    )
    arrive = ease((t - 0.38) / 0.40)
    if arrive:
        chip_row(
            s,
            between(noisy_y + 15, noisy_y, arrive),
            SYMBOLS[3],
            ACTIVE,
            opacity=arrive,
            scale=between(0.90, 1, arrive),
        )


def refocus(s, block, t):
    previous = COMPACT if block == 2 else FOCUS[block + 1]
    layout = previous.move_to(FOCUS[block], glide(t))
    outgoing = 1 - ease(t)
    stack(s, layout, block + 1, glow=outgoing, last_detail=outgoing)
    if block == 2:
        s.math(NOTE, layout.rows[3], NOISY_INPUT, INK, "left")


def trace_arrow(s, corners, progress, color):
    """Trace the input around the block, ending the line at its moving arrowhead."""
    lengths = [math.dist(a, b) for a, b in zip(corners, corners[1:])]
    remaining = progress * sum(lengths)
    line = [corners[0]]
    for start, end, length in zip(corners, corners[1:], lengths):
        dx, dy = (end[0] - start[0]) / length, (end[1] - start[1]) / length
        step = min(length, remaining)
        x, y = start[0] + step * dx, start[1] + step * dy
        line.append((x, y))
        if remaining <= length:
            break
        remaining -= length
    s.draw.line([px(*p) for p in line], fill=color, width=3 * SCALE, joint="curve")
    depth = min(11, step)
    base_x, base_y = x - depth * dx, y - depth * dy
    s.draw.polygon(
        [
            px(x, y),
            px(base_x - depth * 0.5 * dy, base_y + depth * 0.5 * dx),
            px(base_x + depth * 0.5 * dy, base_y - depth * 0.5 * dx),
        ],
        fill=color,
    )
    return x, y


def affine_input_path(s, block, expression_left, prefix, operand, inverse, t):
    """Bring the four unshifted inputs and both causal parameter vectors into the inverse."""
    opacity = ease((t - 0.21) / 0.08) * (1 - ease((t - 0.72) / 0.10))
    if not opacity:
        return

    layout = FOCUS[block]
    from_y, middle = layout.rows[block + 1], AFFINE_Y[block]
    top, height = layout.tops[block], layout.heights[block]
    chip_row(s, from_y, SYMBOLS[block + 1], blend(REST, SOURCE, opacity))
    color = tint(WHITE, BLUE, opacity)
    edge, join = from_y - 22, max(from_y - 45, top + height + 7)
    stems = ease((t - 0.21) / 0.08)
    for x in COLUMNS:
        s.rect(x - 1.4, between(edge, join, stems), x + 1.4, edge, color, 1.4)

    # The mask changes the origins of the parameter arrows, not the input values.
    # Attach the bypass to the operand in the actual TeX equation on either side.
    operand_x = (
        expression_left
        + (math_mask(prefix + "(" + operand).width - math_mask(operand).width / 2)
        / SCALE
    )
    on_left = block == 2
    outer_x = operand_x if on_left else RIGHT + 23
    source_x = COLUMNS[-1] if on_left else COLUMNS[0]
    sweep = ease((t - 0.25) / 0.13)
    if sweep:
        lo, hi = sorted((source_x, between(source_x, outer_x, sweep)))
        s.rect(lo - 1.4, join - 1.4, hi + 1.4, join + 1.4, color, 1.4)

    rise = ease((t - 0.38) / 0.15)
    if rise:
        if on_left:
            x, tip = operand_x, between(join, middle + 17, rise)
            s.arrow(x, join + 1, tip, color, 3, (13, 12))
        else:
            corners = [
                (outer_x, join),
                (outer_x, top - 8),
                (operand_x, top - 8),
                (operand_x, middle + 15),
            ]
            x, tip = trace_arrow(s, corners, rise, color)
        label = ease((t - 0.37) / 0.05) * (1 - ease((t - 0.51) / 0.04))
        if not on_left:
            # Let the arrow finish the turn alone while mu and sigma dock above it.
            label *= ease((tip - top + 3) / 20)
        if label:
            s.math(x, tip - 17, operand, tint(WHITE, BLUE, label))

    # The per-position predictions form two vectors. Dock each at its own
    # operand at the same time as the separate data arrow reaches x.
    group = ease((t - 0.32) / 0.06) * (1 - ease((t - 0.51) / 0.04))
    if group:
        arrive = ease((t - 0.34) / 0.17)
        center = (COLUMNS[0] + COLUMNS[-1]) / 2
        for term, term_prefix, offset in (
            (r"\bm{\mu}", "(" + operand + r"-\bm{\mu}", -20),
            (r"\bm{\sigma}", inverse, 20),
        ):
            end = (
                expression_left
                + (math_mask(prefix + term_prefix).width - math_mask(term).width / 2)
                / SCALE
            )
            s.math(
                between(center + offset, end, arrive),
                between(middle + 13, middle, arrive),
                term,
                tint(WHITE, BLUE, group),
            )


def encode(s, block, t):
    layout = FOCUS[block]
    from_y, to_y = layout.rows[block + 1], layout.rows[block]
    top, height = layout.tops[block], layout.heights[block]
    middle = AFFINE_Y[block]
    driver = (r"\bm{u}", r"\bm{v}", r"\tilde{\bm{x}}")[block]
    inverse = rf"({driver}-\bm{{\mu}})\oslash\bm{{\sigma}}"
    if block == 2:
        prefix, expression = "", inverse + "="
        expression_left = COLUMNS[0] - 38 - math_mask(expression).width / SCALE
    else:
        prefix, expression = "=", "=" + inverse
        expression_left = COLUMNS[-1] + 38
    cue = min(ease(t / 0.09), 1 - ease((t - 0.20) / 0.08))
    stack(s, layout, block + 1, reading=cue)

    # As in decoding, the BOS and shifted inputs predict mu and sigma.
    # In training they are all available at once, in the same causal order.
    shift = PITCH if block == 1 else -PITCH
    params = min(ease((t - 0.12) / 0.11), 1 - ease((t - 0.30) / 0.07))
    for i, x in enumerate(COLUMNS, 1):
        start = x + shift
        if cue:
            bottom = top + height
            tip = between(from_y - 24, bottom + 1, ease(t / 0.14))
            s.arrow(start, from_y - 24, tip, tint(WHITE, BLUE, cue))
        if params:
            drift = glide((t - 0.17) / 0.19)
            s.math(
                between(start, x, drift),
                between(top - 16, middle, drift),
                rf"\scriptstyle\mu_{{{i}}}\;\sigma_{{{i}}}",
                tint(WHITE, BLUE, params),
            )

    affine_input_path(s, block, expression_left, prefix, driver, inverse, t)

    # The inverse of mu + sigma * input. Show the vector operation beside
    # four blue result chips, then lift them into the preceding row.
    equation = ease((t - 0.51) / 0.08)
    if equation:
        ink = tint(WHITE, INK, equation * (1 - ease((t - 0.75) / 0.12)))
        s.math(expression_left, middle, expression, ink, "left")
    emit = ease((t - 0.59) / 0.08)
    if emit:
        travel = glide((t - 0.75) / 0.21)
        chip_row(
            s,
            between(middle, to_y, travel),
            SYMBOLS[block],
            ACTIVE,
            halo=0 < travel < 1,
            opacity=emit,
            scale=between(0.85, 1, emit),
        )

    if block == 2 and t < 0.65:
        s.math(
            NOTE, from_y, NOISY_INPUT, tint(INK, WHITE, ease((t - 0.57) / 0.08)), "left"
        )
    reveal = ease((t - (0.65 if block == 2 else 0.42)) / 0.12)
    if reveal:
        log_change(s, layout, block, opacity=reveal, detail=reveal)


def likelihood(s, t):
    travel = glide(t / 0.31)
    layout = FOCUS[0].move_to(COMPACT, travel)
    stack(s, layout, 0, glow=1 - travel, last_detail=1 - travel)
    if travel < 1:
        chip_row(s, layout.rows[0], "z", blend(ACTIVE, (WHITE, SECONDARY), travel))
    # Assemble the likelihood below the stack with one sum over the blocks.
    label = ease((t - 0.25) / 0.11)
    base = ease((t - 0.34) / 0.1)
    s.math(
        NOTE,
        layout.rows[0],
        BASE_DENSITY,
        tint(WHITE, INK, travel * (1 - base)),
        "left",
    )
    lhs = r"\log p_\theta(\tilde{\bm{x}}\mid c_1,c_2)="
    x_base = 280 + math_mask(lhs).width / SCALE + 9
    if label:
        s.text(
            LEFT,
            OBJECTIVE_Y,
            "Exact log likelihood",
            24,
            tint(WHITE, INK, label),
            "medium",
        )
        s.math(280, OBJECTIVE_Y, lhs, tint(WHITE, INK, label), "left")
        s.math(x_base, OBJECTIVE_Y, BASE_DENSITY, tint(WHITE, INK, base), "left")
    add = ease((t - 0.43) / 0.13)
    if add:
        x = x_base + math_mask(BASE_DENSITY).width / SCALE + 9
        s.math(x, OBJECTIVE_Y, "+", tint(WHITE, INK, add), "left")
        s.math(
            x + 27, OBJECTIVE_Y, r"\sum_{b}" + LOG_DET, tint(WHITE, TEAL, add), "left"
        )


# Match the sampling loop length. Only the focus moves between passes.
INTRO, SHIFT, PASS, SUMMARY, RESET = 156, 42, 168, 219, 54
FRAME_COUNT = INTRO + 3 * (SHIFT + PASS) + SUMMARY + RESET
# Both posters show the lavender block in the same pose, in opposite directions.
POSTER_FRAME = INTRO + SHIFT + round(PASS * 0.68)


def render(frame):
    s = Stage()
    if frame < INTRO:
        add_noise(s, frame / INTRO)
        return s.image
    frame -= INTRO
    for block in (2, 1, 0):
        if frame < SHIFT:
            refocus(s, block, frame / SHIFT)
            return s.image
        frame -= SHIFT
        if frame < PASS:
            encode(s, block, frame / PASS)
            return s.image
        frame -= PASS
    if frame < SUMMARY:
        likelihood(s, frame / SUMMARY)
        return s.image
    likelihood(s, 1)
    opening = Stage()
    add_noise(opening, 0)
    return Image.blend(s.image, opening.image, ease((frame - SUMMARY) / RESET))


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
