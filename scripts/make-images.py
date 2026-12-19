"""Draws the link-preview image (site/share.png, 1200x630) and the icons (site/icon.png 180 for iOS,
favicon.png 32, icon-192/512.png and icon-maskable.png for the web app manifest).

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
    """A rounded chip with an icon (drawn by draw_icon(x, y, h, w)) and a label; returns its right edge."""
    tw = d.textlength(label, font=f)
    w = 15 + icon_w + 10 + tw + 19
    d.rounded_rectangle((x, y, x + w, y + h), radius=h // 2, fill=(24, 22, 31), outline=LINE, width=2)
    draw_icon(x + 15, y, h, icon_w)
    d.text((x + 15 + icon_w + 10, y + h / 2 - 1), label, font=f, fill=TEXT, anchor='lm')
    return x + w


def pill(d, text, color, fill=None, f=None):
    """A small badge like the site's age / "ново" / "изтича" labels, drawn centred in the icon slot."""
    def draw(x, y, h, w):
        bh = h - 26
        top = y + 13
        d.rounded_rectangle((x, top, x + w, top + bh), radius=bh // 2, fill=fill, outline=color, width=2)
        d.text((x + w / 2, top + bh / 2 - 1), text, font=f, fill=BG if fill else color, anchor='mm')
    return draw


def posters(img):
    """Layer three illustrated cards, supersampled for smooth rotated edges."""
    scale = 3
    size = (202 * scale, 280 * scale)
    mask = Image.new('L', size)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, *size), 20 * scale, fill=255)
    for x, y, angle, sky, horizon in [
        (979, 416, 13, '#136566', '#54e3b2'),
        (1086, 403, -16, '#a14462', '#ffb561'),
        (1026, 384, -5, '#4732b6', '#bc99ff'),
    ]:
        card = Image.linear_gradient('L').resize(size)
        card = Image.composite(Image.new('RGB', size, horizon), Image.new('RGB', size, sky), card)
        d = ImageDraw.Draw(card, 'RGBA')
        d.ellipse((275, 300, 555, 580), fill=(255, 242, 222, 130))
        for ridge, opacity in [
            ([(0, 510), (173, 372), (380, 543), (606, 405)], 100),
            ([(0, 630), (390, 477), (606, 603)], 150),
            ([(0, 561), (606, 732)], 210),
        ]:
            d.polygon(ridge + [(606, 840), (0, 840)], fill=(24, 16, 62, opacity))
        if angle == -5:
            # Search lens with a play button.
            d.line((375, 420, 466, 511), fill=WHITE, width=38)
            d.ellipse((447, 492, 485, 530), fill=WHITE)
            d.ellipse((131, 175, 425, 469), fill=(30, 18, 88, 160), outline=WHITE, width=29)
            d.polygon([(247, 257), (247, 387), (351, 322)], fill=WHITE)
        d.rounded_rectangle((0, 0, size[0] - 1, size[1] - 1), 60, outline=(255, 255, 255, 95), width=5)
        card.putalpha(mask)
        card = card.rotate(angle, resample=Image.Resampling.BICUBIC, expand=True)
        card = card.resize((card.width // scale, card.height // scale), Image.Resampling.LANCZOS)
        pos = (x - card.width // 2, y - card.height // 2)
        shadow = Image.new('L', img.size)
        shadow.paste(card.getchannel('A'), (pos[0], pos[1] + 10))
        img.paste((9, 6, 24), (0, 0, *img.size), shadow.filter(ImageFilter.GaussianBlur(16)))
        img.paste(card, pos, card)


def og():
    W, H = 1200, 630
    img = glow((W, H), (1040, 310), 290, ACCENT, 0.46)
    img = Image.blend(img, glow((W, H), (0, 620), 250, OK, 0.45), 0.23)
    posters(img)
    d = ImageDraw.Draw(img)
    x = 68
    # Headline on two lines (the tagline is only on the site).
    lead = font('seguibl.ttf', 56)
    d.text((x, 150), 'Най-бързият начин да намериш', font=lead, fill=TEXT, anchor='ls')
    d.text((x, 222), 'търсеното в каталога на HBO Max', font=lead, fill=WHITE, anchor='ls')
    f = font('seguisb.ttf', 29)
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
            cx = chip(d, cx, 300 + i * 80, label, w, draw, f) + 14
    d.text((x, 548), 'immitev.github.io/hbo-max-bg', font=font('seguisb.ttf', 26), fill=(170, 166, 188), anchor='lm')
    img.save(ROOT / 'site' / 'share.png', optimize=True)


def icon_art(size, zoom=1.0, round_corners=False):
    """Magnifier with a play button: "the search engine for what to watch".

    Drawn on a 512 grid at 4x and scaled down. zoom > 1 enlarges the glyph for tiny favicons;
    zoom 1 keeps it inside the 80% circle that maskable (Android) icons may crop to.
    """
    k, W = 4, 512 * 4
    mask = Image.radial_gradient('L').resize((W * 2, W * 2)).crop((240, 1650, 240 + W, 1650 + W))
    img = Image.composite(Image.new('RGB', (W, W), BG), Image.new('RGB', (W, W), (57, 48, 93)), mask)
    d = ImageDraw.Draw(img)
    ink, rim = (23, 19, 41), (250, 249, 255)

    def pt(x, y):  # grid point, zoomed around the centre
        return (256 + (x - 256) * zoom) * k, (256 + (y - 256) * zoom) * k

    def disc(x, y, r, c):
        (cx, cy), r = pt(x, y), r * zoom * k
        d.ellipse((cx - r, cy - r, cx + r, cy + r), fill=c)

    d.polygon([pt(282, 326), pt(326, 282), pt(400, 356), pt(356, 400)], fill=rim)  # handle
    disc(378, 378, 31, rim)
    disc(222, 222, 154, rim)  # lens rim
    disc(222, 222, 111, ink)
    x, y, r = 216, 224, 79    # play triangle with rounded corners
    tri = [(x - .52 * r, y - .87 * r), (x + r, y), (x - .52 * r, y + .87 * r)]
    d.polygon([pt(*p) for p in tri], fill=ACCENT)
    d.line([pt(*p) for p in tri + tri[:1]], fill=ACCENT, width=round(.22 * r * zoom * k))
    for p in tri:
        disc(*p, .11 * r, ACCENT)

    img = img.convert('RGBA')
    if round_corners:
        m = Image.new('L', (W, W))
        ImageDraw.Draw(m).rounded_rectangle((0, 0, W - 1, W - 1), radius=W * 0.22, fill=255)
        img.putalpha(m)
    return img.resize((size, size), Image.Resampling.LANCZOS)


def icon():
    site = ROOT / 'site'
    icon_art(180).convert('RGB').save(site / 'icon.png', optimize=True)  # apple-touch: iOS rounds it
    icon_art(32, zoom=1.2, round_corners=True).save(site / 'favicon.png', optimize=True)
    for n in (192, 512):
        icon_art(n, zoom=1.08, round_corners=True).save(site / f'icon-{n}.png', optimize=True)
    icon_art(512).convert('RGB').save(site / 'icon-maskable.png', optimize=True)


if __name__ == '__main__':
    og()
    icon()
    print('Wrote site/share.png and the icons')
