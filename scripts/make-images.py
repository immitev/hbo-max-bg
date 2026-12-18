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


def chip(d, x, y, label, draw_icon, f, h=64):
    tw = d.textlength(label, font=f)
    icon_w = 84 if draw_icon is flag_badge else 40
    w = 28 + icon_w + 14 + tw + 30
    d.rounded_rectangle((x, y, x + w, y + h), radius=h // 2, fill=(24, 22, 31), outline=LINE, width=2)
    if draw_icon is flag_badge:
        flag_badge(d, x + 22, y + 10, 84, h - 20, font('segoeuib.ttf', 20))
    else:
        draw_icon(d, x + 24, y + (h - 40) / 2, 40, OK)
    d.text((x + 28 + icon_w + 14, y + h / 2), label, font=f, fill=TEXT, anchor='lm')
    return x + w


def og():
    W, H = 1200, 630
    img = glow((W, H), (1050, 40), 330, ACCENT, 0.28)
    img = Image.blend(img, glow((W, H), (80, 640), 260, OK, 0.5), 0.25)
    d = ImageDraw.Draw(img)
    x = 80
    d.text((x, 96), 'HBO Max', font=font('seguibl.ttf', 64), fill=ACCENT)
    big = font('seguibl.ttf', 84)
    for y, word, rest in ((176, 'Min', ' лутане,'), (276, 'Max', ' гледане')):
        d.text((x, y), word, font=big, fill=ACCENT)
        d.text((x + d.textlength(word, font=big), y), rest, font=big, fill=TEXT)
    d.text((x, 398), 'БГ дублаж и субтитри · IMDb · възраст · нови и изтичащи',
           font=font('segoeui.ttf', 30), fill=MUTED)
    f = font('seguisb.ttf', 28)
    cx = chip(d, x, 466, 'Български', flag_badge, f)
    cx = chip(d, cx + 16, 466, 'дублаж', audio_icon, f)
    chip(d, cx + 16, 466, 'субтитри', subs_icon, f)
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
