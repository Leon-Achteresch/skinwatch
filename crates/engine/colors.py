import io
import json
import math
import re
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image

KINDS = {"Gewehr", "Pistole", "Messer", "Maschinenpistole", "Schwere Waffe", "Handschuhe", "Ausrüstung", "Agent"}
WEAR = re.compile(r" \((Factory New|Minimal Wear|Field-Tested|Well-Worn|Battle-Scarred)\)$")
ORDER = ["Factory New", "Minimal Wear", "Field-Tested", "Well-Worn", "Battle-Scarred", None]
TARGET = Path(__file__).parent / "src" / "colors.json"
VIVID = 0.055
SAME = 0.07
BLACK = 0.18
LIGHTNESS = 0.15


def oklab(rgb):
    red, green, blue = (value / 255 / 12.92 if value <= 10.31 else ((value / 255 + 0.055) / 1.055) ** 2.4 for value in rgb)
    long = (0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue) ** (1 / 3)
    middle = (0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue) ** (1 / 3)
    short = (0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue) ** (1 / 3)
    return (
        0.2104542553 * long + 0.7936177850 * middle - 0.0040720468 * short,
        1.9779984951 * long - 2.4285922050 * middle + 0.4505937099 * short,
        0.0259040371 * long + 0.7827717662 * middle - 0.8086757660 * short,
    )


def tone(rgb):
    light, green_red, blue_yellow = oklab(rgb)
    strength = 0.8 / (light + 0.1)
    return light, green_red * strength, blue_yellow * strength


def is_vivid(rgb):
    light, green_red, blue_yellow = tone(rgb)
    return light > BLACK and math.hypot(green_red, blue_yellow) > VIVID


def difference(one, other):
    light, green_red, blue_yellow = (a - b for a, b in zip(one, other))
    return LIGHTNESS * light ** 2 + green_red ** 2 + blue_yellow ** 2


def groups_of(pixels, total, least):
    if not pixels:
        return []
    row = Image.new("RGB", (len(pixels), 1))
    row.putdata(pixels)
    small = row.quantize(12, method=Image.Quantize.MEDIANCUT, kmeans=3)
    palette = small.getpalette()
    groups = []
    for count, index in sorted(small.getcolors(), reverse=True):
        rgb = palette[index * 3:index * 3 + 3]
        own = tone(rgb)
        distance = lambda group: difference(group[2], own)
        near = min(groups, key=distance, default=None)
        if near and distance(near) < SAME ** 2:
            near[0] += count
        else:
            groups.append([count, rgb, own])
    groups.sort(key=lambda group: -group[0])
    return [(rgb, round(100 * count / total)) for count, rgb, _ in groups if count / total >= least]


def colors_of(image):
    image = image.convert("RGBA")
    image.thumbnail((128, 128))
    solid = [pixel[:3] for pixel in image.getdata() if pixel[3] > 200]
    if not solid:
        return None
    vivid = [pixel for pixel in solid if is_vivid(pixel)]
    calm = [pixel for pixel in solid if not is_vivid(pixel)]
    found = groups_of(vivid, len(solid), 0.015)[:4] + groups_of(calm, len(solid), 0.08)[:2]
    found.sort(key=lambda color: -color[1])
    return " ".join(f"{bytes(rgb).hex()}:{share}" for rgb, share in found) or None


def load(entry):
    name, url = entry
    for _ in range(3):
        try:
            request = urllib.request.Request(f"{url}/256fx256f" if "steamstatic" in url else url, headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(request, timeout=30) as answer:
                return name, colors_of(Image.open(io.BytesIO(answer.read())))
        except Exception as error:
            problem = error
    print(name, problem, file=sys.stderr)
    return name, None


def main():
    items = json.loads(Path(sys.argv[1]).read_text())["items"]
    best = {}
    for item in items:
        name = item["name"].replace("StatTrak™ ", "").replace("Souvenir ", "")
        if item["category"] not in KINDS or not item.get("imageUrl") or name != item["name"]:
            continue
        wear = WEAR.search(name)
        rank = ORDER.index(wear and wear[1])
        family = WEAR.sub("", name)
        if family not in best or rank < best[family][0]:
            best[family] = (rank, item["imageUrl"])
    known = json.loads(TARGET.read_text()) if TARGET.exists() else {}
    missing = [(name, url) for name, (_, url) in best.items() if name not in known]
    print(len(best), "skins,", len(missing), "new")
    with ThreadPoolExecutor(24) as pool:
        known.update((name, colors) for name, colors in pool.map(load, missing) if colors)
    TARGET.write_text(json.dumps(dict(sorted(known.items())), ensure_ascii=False, indent=0) + "\n")


main()
