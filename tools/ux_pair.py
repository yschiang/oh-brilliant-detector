from PIL import Image, ImageDraw, ImageFont
F = '/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc'
def font(sz): return ImageFont.truetype(F, sz, index=3)
BG, INK, RED, GREEN, LINE = (243, 245, 247), (23, 32, 42), (168, 31, 34), (0, 108, 16), (200, 207, 214)
def pair(name, title, note, before, after, crop=None):
    a, b = Image.open(before).convert('RGB'), Image.open(after).convert('RGB')
    if crop: a, b = a.crop(crop), b.crop(crop)
    h = max(a.height, b.height); pad, gap, head = 40, 40, 250
    W = pad * 2 + a.width + gap + b.width; im = Image.new('RGB', (W, head + h + pad), BG); d = ImageDraw.Draw(im)
    d.text((pad, 28), title, font=font(58), fill=INK); d.text((pad, 108), note, font=font(38), fill=(92, 103, 115))
    for x, lab, col, src in [(pad, '改之前', RED, a), (pad + a.width + gap, '改之後', GREEN, b)]:
        d.rounded_rectangle((x, 178, x + 200, 236), 12, fill=col); d.text((x + 100, 207), lab, font=font(40), fill='white', anchor='mm')
        im.paste(src, (x, head)); d.rectangle((x - 2, head - 2, x + src.width + 1, head + src.height + 1), outline=LINE, width=3)
    im.save(name); print(name, im.size)
def strip(name, title, note, before, after, vh=1688, tw=250):
    rows = []
    for src in (before, after):
        im = Image.open(src).convert('RGB'); n = -(-im.height // vh); th = round(vh * tw / im.width); tiles = []
        for k in range(n):
            t = Image.new('RGB', (im.width, vh), BG); t.paste(im.crop((0, k * vh, im.width, min(im.height, (k + 1) * vh))), (0, 0)); tiles.append(t.resize((tw, th), Image.LANCZOS))
        rows.append((tiles, round(im.height / vh, 1)))
    pad, gap = 40, 14; th = rows[0][0][0].height; W = pad * 2 + max(len(r[0]) for r in rows) * (tw + gap) - gap
    im = Image.new('RGB', (W, 170 + 2 * (th + 110) + pad), BG); d = ImageDraw.Draw(im)
    d.text((pad, 28), title, font=font(58), fill=INK); d.text((pad, 108), note, font=font(38), fill=(92, 103, 115)); y = 180
    for (tiles, n), lab, col in zip(rows, ('改之前', '改之後'), (RED, GREEN)):
        d.rounded_rectangle((pad, y, pad + 200, y + 58), 12, fill=col); d.text((pad + 100, y + 29), lab, font=font(40), fill='white', anchor='mm')
        d.text((pad + 224, y + 29), f'要滑 {n} 個螢幕', font=font(40), fill=INK, anchor='lm'); y += 78
        for k, t in enumerate(tiles):
            x = pad + k * (tw + gap); im.paste(t, (x, y)); d.rectangle((x - 1, y - 1, x + tw, y + th), outline=LINE, width=2)
        y += th + 32
    im.save(name); print(name, im.size)
pair('好用度 1 調規則 改前改後.png', '1. 調規則：拉拉桿的時候', '改之前只看得到分數。改之後分數和圖都固定在上面。', 'before/tune_slider.png', 'after/tune_slider.png')
pair('好用度 2 第一個畫面 改前改後.png', '2. 進到一頁的第一個畫面', '改之前整個畫面都是字。改之後第一眼就有圖。', 'before/rules_top.png', 'after/rules_top.png')
strip('好用度 3 紅隊頁長度 改前改後.png', '3. 紅隊那一頁有多長', '每一格是手機的一個螢幕。細節收起來了，要看再點開。', 'before/redteam_full.png', 'after/redteam_full.png')
pair('好用度 4 帶走規則 改前改後.png', '4. 把規則帶走', '改之後每張卡片都能直接複製規則，也能點開看。', 'before/rules_card.png', 'after/rules_card.png')
