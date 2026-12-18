"""Draws the link-preview image (site/share.png, 1200x630) and the home-screen icon (site/icon.png, 180x180).

Run on Windows (uses Segoe UI): python scripts/make-images.py
The images hold no catalog numbers, so they don't go stale between scans.
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
FONTS = Path('C:/Windows/Fonts')
BG, PANEL, LINE = (15, 14, 19), (32, 29, 41), (55, 51, 68)
TEXT, MUTED, ACCENT, OK = (238, 236, 242), (155, 151, 168), (139, 123, 255), (67, 211, 152)
WHITE, GREEN, RED = (255, 255, 255), (0, 150, 110), (214, 38, 18)


def font(name, size):
    return ImageFont.truetype(str(FONTS / name), size)


def glow(size, center, radius, color, strength):
    layer = Image.new('RGB', size, BG)
    d = ImageDraw.Draw(layer)
    x, y = center
    d.ellipse((x - radius, y - radius, x + radius, y + radius), fill=color)
    layer = layer.filter(ImageFilter.GaussianBlur(radius * 0.6))
    return Image.blend(Image.new('RGB', size, BG), layer, strength)


def flag_badge(d, x, y, w, h, f):
    """Rounded "БГ" badge with a white-green-red stripe, as on the site."""
    d.rounded_rectangle((x, y, x + w, y + h), radius=h // 2, fill=PANEL, outline=(110, 106, 125), width=2)
    tw = d.textlength('БГ', font=f)
    d.text((x + (w - tw) / 2, y + h * 0.37), 'БГ', font=f, fill=TEXT, anchor='lm')
    s = max(2, h // 16)
    bottom = y + h - h * 0.13
    for i, c in enumerate((WHITE, GREEN, RED)):
        top = bottom - (3 - i) * s
        d.rectangle((x + h * 0.35, top, x + w - h * 0.35, top + s - 1), fill=c)


def subs_icon(d, x, y, s, color):
    k = s / 24
    d.rounded_rectangle((x + 3 * k, y + 5 * k, x + 21 * k, y + 19 * k), radius=2.5 * k, outline=color, width=max(2, round(2 * k)))
    for x1, y1, x2 in ((7, 15, 11), (14, 15, 17), (7, 11, 9), (12, 11, 17)):
        d.line((x + x1 * k, y + y1 * k, x + x2 * k, y + y1 * k), fill=color, width=max(2, round(2 * k)))


def audio_icon(d, x, y, s, color):
    k = s / 24
    w = max(2, round(2 * k))
    d.polygon([(x + 11 * k, y + 5 * k), (x + 6 * k, y + 9 * k), (x + 3 * k, y + 9 * k),
               (x + 3 * k, y + 15 * k), (x + 6 * k, y + 15 * k), (x + 11 * k, y + 19 * k)], outline=color, width=w)
    d.arc((x + 8.5 * k, y + 8.5 * k, x + 18.5 * k, y + 15.5 * k), -60, 60, fill=color, width=w)
    d.arc((x + 9.5 * k, y + 5.5 * k, x + 22.5 * k, y + 18.5 * k), -60, 60, fill=color, width=w)


def chip(d, x, y, label, icon_w, draw_icon, f, h=60):
    """A rounded chip with an icon (drawn by draw_icon(x, y, h)) and a label; returns its right edge."""
    tw = d.textlength(label, font=f)
    w = 22 + icon_w + 12 + tw + 26
    d.rounded_rectangle((x, y, x + w, y + h), radius=h // 2, fill=(24, 22, 31), outline=LINE, width=2)
    draw_icon(x + 22, y, h, icon_w)
    d.text((x + 22 + icon_w + 12, y + h / 2), label, font=f, fill=TEXT, anchor='lm')
    return x + w


def pill(d, text, color, fill=None, f=None):
    """A small badge like the site's age / "ново" / "изтича" labels, drawn centred in the icon slot."""
    def draw(x, y, h, w):
        bh = h - 26
        top = y + 13
        d.rounded_rectangle((x, top, x + w, top + bh), radius=bh // 2, fill=fill, outline=color, width=2)
        d.text((x + w / 2, top + bh / 2), text, font=f, fill=WHITE if fill else color, anchor='mm')
    return draw


def og():
    W, H = 1200, 630
    img = glow((W, H), (1050, 40), 330, ACCENT, 0.28)
    img = Image.blend(img, glow((W, H), (80, 640), 260, OK, 0.5), 0.25)
    d = ImageDraw.Draw(img)
    x = 80
    # "HBO Max" leads; the tagline sits on one line under it, with min / max in the accent colour.
    d.text((x, 56), 'HBO Max', font=font('seguibl.ttf', 150), fill=TEXT)
    tag = font('seguibl.ttf', 62)
    cx = x + 6
    for part, color in (('min', ACCENT), (' лутане, ', TEXT), ('max', ACCENT), (' гледане', TEXT)):
        d.text((cx, 262), part, font=tag, fill=color)
        cx += d.textlength(part, font=tag)

    f = font('seguisb.ttf', 27)
    small = font('segoeuib.ttf', 19)
    gold = (245, 197, 24)
    orange = (255, 154, 60)
    star = lambda x, y, h, w: d.text((x + w / 2, y + h / 2), '★', font=font('seguisym.ttf', 30), fill=gold, anchor='mm')
    icon = lambda fn: (lambda x, y, h, w: fn(d, x + (w - 34) / 2, y + (h - 34) / 2, 34, OK))
    rows = [
        [('БГ дублаж', 34, icon(audio_icon)), ('БГ субтитри', 34, icon(subs_icon)), ('IMDb рейтинг', 30, star)],
        [('Възраст', 58, pill(d, '12+', gold, f=small)), ('Нови', 66, pill(d, 'ново', ACCENT, fill=ACCENT, f=small)),
         ('Изтичащи', 92, pill(d, 'изтича', orange, f=small))],
    ]
    for i, row in enumerate(rows):
        cx = x
        for label, w, draw in row:
            cx = chip(d, cx, 380 + i * 78, label, w, draw, f) + 14
    d.text((x, 578), 'immitev.github.io/hbo-max-bg', font=font('segoeui.ttf', 24), fill=(120, 116, 134), anchor='lm')
    img.save(ROOT / 'site' / 'share.png', optimize=True)


def icon():
    S = 180
    img = glow((S, S), (150, 20), 90, ACCENT, 0.35)
    d = ImageDraw.Draw(img)
    f = font('seguibl.ttf', 76)
    d.text((S / 2, 80), 'БГ', font=f, fill=TEXT, anchor='mm')
    for i, c in enumerate((WHITE, GREEN, RED)):
        y = 128 + i * 12
        d.rectangle((40, y, 140, y + 11), fill=c)
    img.save(ROOT / 'site' / 'icon.png', optimize=True)


if __name__ == '__main__':
    og()
    icon()
    print('Wrote site/share.png and site/icon.png')
