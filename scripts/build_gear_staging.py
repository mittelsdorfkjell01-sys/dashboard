"""Turn makers' public product lists into a gear staging file for review.

Reads Shopify product lists saved as HOST.PAGE.json and keeps facts only:
brand, model, season and sizes. Colours, prices, texts and photos are dropped,
and so are spare parts, bags, packages and used boards. The result is marked
`needs_review`, so the importer refuses it until a person has accepted it.

  python -I scripts/build_gear_staging.py RAW_DIR OUT_DIR --checked 2026-12-22T12:00:00Z
"""

from __future__ import annotations

import argparse
import collections
import json
import re
from pathlib import Path

BRANDS = {
    "airush.com": "Airush", "armstrongfoils.com": "Armstrong", "axisfoils.com": "AXIS",
    "cabrinha.com": "Cabrinha", "chillisurfboards.com": "Chilli", "chinooksailing.com": "Chinook",
    "cisurfboards.com": "Channel Islands", "dhdsurf.com": "DHD", "ensis.surf": "Ensis",
    "exocet-original.com": "Exocet", "firewiresurfboards.com": "Firewire", "futuresfins.com": "Futures",
    "harlemkitesurfing.com": "Harlem", "haydenshapes.com": "Haydenshapes", "jsindustries.com": "JS Industries",
    "us.jsindustries.com": "JS Industries", "liftfoils.com": "Lift Foils", "loftsails.com": "Loftsails",
    "mysticboarding.com": "Mystic", "neilpryde.com": "NeilPryde", "prolimit.com": "Prolimit",
    "pyzelsurfboards.com": "Pyzel", "rideengine.com": "Ride Engine", "sharpeyesurfboards.com": "Sharp Eye",
    "slingshotsports.com": "Slingshot", "star-board.com": "Starboard", "surffcs.com": "FCS",
    "unifiber.net": "Unifiber", "www.naish.com": "Naish", "www.northkb.com": "North",
    "us.oneill.com": "O'Neill", "www.oneill.com": "O'Neill", "eu.oneill.com": "O'Neill",
    "gong-galaxy.com": "GONG", "www.gong-galaxy.com": "GONG",
    "ripcurl.com": "Rip Curl", "www.ripcurl.com": "Rip Curl", "www.dakine.com": "Dakine",
    "www.billabong.com": "Billabong",
    "www.c-skins.com": "C-Skins", "www.xcelwetsuits.com": "Xcel", "www.tahesport.com": "Tahe",
}

# Makers without an open list: their product pages were read one by one into the
# same format, with our category as product type and the page address as `url`.
PAGE_BRANDS = {
    "www.duotonesports.com": "Duotone", "www.ion-products.com": "ION", "flysurfer.com": "Flysurfer",
    "corekites.com": "CORE", "www.eleveightkites.com": "Eleveight", "www.f-one.world": "F-One",
    "ozonekites.com": "Ozone", "jp-australia.com": "JP-Australia", "patrik-windsurf.com": "Patrik",
    "simmerstyle.com": "Simmer Style", "www.manera.com": "Manera", "www.nspsurfboards.com": "NSP",
    "www.torq-surfboards.com": "Torq", "www.gunsails.com": "GunSails", "www.sabfoil.com": "Sabfoil",
}
BRANDS |= PAGE_BRANDS

# Product type (or tag) of each shop -> catalogue category.
# The surfboards of kite makers are kite boards.
TYPES: dict[str, dict[str, str]] = {
    "airush.com": {"Kites": "kite", "Boards": "kiteboard", "Surf Boards": "kiteboard", "Foil Boards": "foil_board", "Bars": "bar"},
    "armstrongfoils.com": {"Front Foils": "foil", "Foil Kits": "foil", "Boards": "foil_board", "Wings": "wing"},
    "axisfoils.com": {"Foil Wing": "foil", "Foil Board": "foil_board"},
    "chillisurfboards.com": {"Surfboard": "surfboard"},
    "chinooksailing.com": {"Booms": "boom", "Masts": "mast", "Fins": "fin", "Sails": "windsurf_sail"},
    "cisurfboards.com": {"Surfboards": "surfboard"},
    "dhdsurf.com": {"Surfboard": "surfboard"},
    "ensis.surf": {"Wing": "wing", "Board": "foil_board", "Foil Set": "foil", "Foil Front": "foil", "Drysuit": "wetsuit"},
    "firewiresurfboards.com": {"Surfboards": "surfboard"},
    "futuresfins.com": {"Fins": "fin"},
    "harlemkitesurfing.com": {"Kites": "kite", "Boards": "kiteboard", "Bars": "bar", "Wings": "wing"},
    "haydenshapes.com": {"FutureFlex": "surfboard", "ALT Series": "surfboard", "PU Performance": "surfboard", "HS Signature": "surfboard", "Carbonyx": "surfboard"},
    "jsindustries.com": {"X-Series": "surfboard", "Performance": "surfboard", "Summer": "surfboard", "Youth Series": "surfboard", "Funboard": "surfboard", "Softboard": "surfboard"},
    "liftfoils.com": {"Wing": "foil", "Foil Board": "foil_board"},
    "loftsails.com": {"Windsurf Mast": "mast", "Bump & Jump": "windsurf_sail", "Camber": "windsurf_sail"},
    "prolimit.com": {"Wetsuits": "wetsuit", "Kitesurf Harnesses": "harness", "Windsurf Harnesses": "harness", "Wingsurf Harnesses": "harness", "Booms": "boom"},
    "pyzelsurfboards.com": {"High Performance": "surfboard", "Daily Drivers": "surfboard", "FunFormance": "surfboard", "Guns": "surfboard", "Grom": "surfboard", "Legacy Models": "surfboard"},
    "rideengine.com": {"Harnesses": "harness", "Wetsuits": "wetsuit"},
    "sharpeyesurfboards.com": {"Shortboard": "surfboard"},
    "slingshotsports.com": {"Foil Boards": "foil_board", "Kites": "kite", "Twin Tips": "kiteboard", "Foil Front Wings": "foil", "Surfboards": "kiteboard", "Kite Bars": "bar", "Wings": "wing"},
    "star-board.com": {"Windsurf Board": "windsurf_board", "Windfoil Board": "windsurf_board", "Wingfoil Board": "foil_board", "Foilboard": "foil_board", "Inflatable Foilboard": "foil_board", "Windsurf Fin": "fin", "Wingfoil Wing": "wing"},
    "surffcs.com": {"Thrusters": "fin", "Longboard": "fin", "Quads": "fin", "Twins": "fin", "Keels": "fin"},
    "www.naish.com": {
        "Twintip": "kiteboard", "Semi-Complete": "foil", "Front Wing": "foil", "Kite": "kite", "Sail": "windsurf_sail",
        "Windsurfsail": "windsurf_sail", "Windsurf Board": "windsurf_board", "Windsurf Foil Board": "windsurf_board",
        "Surfboard": "kiteboard", "Wing Board": "foil_board", "Wingboard": "foil_board", "Kite Foil Board": "foil_board",
        "SUP Foil Board": "foil_board", "Downwind Foil Board": "foil_board", "Wing": "wing", "Parawing": "wing", "Bar": "bar",
        "Harness": "harness", "Windsurf Boom": "boom", "Windsurf Mast": "mast",
    },
    "us.oneill.com": {"MENS WETSUITS": "wetsuit", "WOMENS WETSUITS": "wetsuit"},
    "www.oneill.com": {"Wetsuits": "wetsuit"},
    "eu.oneill.com": {"Wetsuits": "wetsuit"},
    "www.c-skins.com": {"Mens Wetsuit": "wetsuit", "Womens Wetsuits": "wetsuit", "Junior Wetsuit": "wetsuit"},
    "www.tahesport.com": {"WINDSURF": "windsurf_board", "MASTS": "mast", "BOOMS": "boom", "SAILS": "windsurf_sail", "FOILBOARD": "foil_board", "WINGS": "wing", "SURF": "surfboard"},
}
TYPES["us.jsindustries.com"] = TYPES["jsindustries.com"]
TYPES["unifiber.net"] = TYPES["exocet-original.com"] = {
    "Masts": "mast", "Mast": "mast", "Booms": "boom", "Boom": "boom", "Fins": "fin", "Fin": "fin",
    "Sails": "windsurf_sail", "Windsurf Sail": "windsurf_sail", "Windsurf Boards": "windsurf_board",
    "Windsurf Board": "windsurf_board", "Freewave": "windsurf_board", "Freeride": "windsurf_board",
    "Racing": "windsurf_board", "Entry Level": "windsurf_board", "Harnesses": "harness", "Wings": "wing",
    "Wing Board": "foil_board",
}
TAGS = {
    "www.northkb.com": {"Kites": "kite", "TwinTips": "kiteboard", "Foilboards": "foil_board", "Front Wings": "foil", "Sails": "windsurf_sail", "Wings": "wing", "Parawings": "wing", "Control Systems": "bar", "Surfboards": "kiteboard"},
    "mysticboarding.com": {"Wetsuits": "wetsuit", "Harnesses": "harness"},
    "www.gong-galaxy.com": {
        f"main_collection:{key}": value for key, value in {
            "surf-planches": "surfboard", "planches-surf": "surfboard", "wing-foil-planches-rigides": "foil_board",
            "planche-gonflable-wingfoil": "foil_board", "surf-foil-planches": "foil_board", "pumping-planches": "foil_board",
            "planche-rigides-wingfoil": "foil_board", "front-wing-parts-fr": "foil", "wings": "wing", "wing-foil-wings": "wing",
            "kite-planches-kitesurf": "kiteboard", "kite-planches-fr": "kiteboard", "kite-planches-twintips": "kiteboard",
            "kite-barres": "bar", "kites": "kite", "kite-kites": "kite", "kite-ailes": "kite", "kite-fr": "kite",
            "lowkite-lowkites": "wing", "neoprene-hommes-fr": "wetsuit", "neoprene-femmes-fr": "wetsuit",
            "neoprene-enfants": "wetsuit", "derives-fr": "fin", "derives_fr": "fin", "accessoires-derives": "fin",
        }.items()
    },
}
TAGS["gong-galaxy.com"] = TAGS["www.gong-galaxy.com"]

# What comes along with a product says nothing about it.
EXTRAS = re.compile(
    r"\b(incl\.?|with|w/o?|without) ?(mast ?bag|sail ?bag|board ?bag|bag|leash|velcro strap)\b|w/o? sailbag|\bavec housse\b|\b\d+ psi( max)?\b|\bavailable now\b|\(100%\)|\bcomplete$", re.I)
PARTS = re.compile(
    r"\b(screws?|bolts? ?\(|washers?|plates?|bladders?|board ?bags?|bags?|day ?bag|covers?|sleeve for|leash(es)?|spare|repair|"
    r"adapt[eo]r|mastadapter|foot ?straps?|valve|gift|t-?shirt|hoodie|sticker|handles?|shim|tool|toolless|protector|traction|demo|"
    r"second|used|blem|factory|pistol grip|out-?haul|deviator|backend|tail end|inflatable boards|sail fins|hanger|occasion|deposit|bundle|packs?|packages?|configurator|extension|clamp|quick release|chicken ?loop|spreader|"
    r"crochet|insurance|warranty|sample|test product|bridle|pulley|template|cleat|clamcleat|depower|pigtails?|leader|leaders|swivel|"
    r"stopper|floats?|battery|efoil|e-foil|e-?box|jet ?board|paddle|i-?sup|sup|supwindsurfing|wakeboard|line ?set|lines?|"
    r"flagging|qr loop|ring|collar|grip set|friction|clip ?set|clip|outhaul|tail ?piece|body|tail \+|daggerboard(?! ast)|plug|"
    r"mast base|sdm base|custom order|custom surfboards|order:|order|bougie|wax|surfskate|g skate|board sock|kids mast bag|"
    r"tail wing|stab|fuselage|weekender|trainer lines|foil drive pocket|skinny link|ltd edition print|bar pads?|toolbox|snowkite boots|connectors?|bearing|wave loop|base bar)\b", re.I)
WET_PARTS = re.compile(
    r"\b(boot(ie)?s?|booties|shoes?|socks?|gloves?|mitten|gants?|chaussons?|cagoules?|hood(?!ed)|poncho|beanie|cap|fleece|base layer|"
    r"rash ?guards?|lycra|tops?|vest|shorts|pants|leggings?|jackets?|jacket|bikini(?! cut)|bottoms?|impact|swim(suit)?|underwear|"
    r"lc round|round|split toe|toe|dry ?bag|hoodie|quickdry|heater|belt|short john(?=x))\b", re.I)
SUIT = re.compile(r"suit|steamer|shorty|spring|john|jane|combinaison|\d/\d|jumpsuit|romper", re.I)
COLOUR = r"(?:light |dark |deep |neon |cobalt |marine |sky |hot |pastel )?(?:black|white|blue|red|green|yellow|orange|pink|purple|grey|gray|navy|teal|fuchsia|mint|aqua|turquoise|gold|silver|sand|olive|cyan|violet|coral|magenta|lime|brown|cream|charcoal|clear)"
COLOURS = re.compile(rf"\b{COLOUR}(?:\s*[/&-]\s*{COLOUR})*\b(?!\s*(diamond|baron|tiger|bull|hawk|child))", re.I)

# Shops that list each colour as a product of its own.
COLOUR_BRANDS = {"Loftsails", "Exocet", "Unifiber", "Ride Engine", "Futures", "Drake", "Starboard"}
LETTER = {"xxs": 0, "2xs": 0, "xs": 1, "s": 2, "m": 3, "l": 4, "xl": 5, "xxl": 6, "2xl": 6, "xxxl": 7, "3xl": 7}
WORD_SIZE = {"small": "S", "medium": "M", "large": "L", "x-large": "XL", "x-small": "XS"}
AREA = {"kite", "wing", "windsurf_sail"}
BOARD = {"surfboard", "foil_board", "windsurf_board", "kiteboard"}


def text(value: str) -> str:
    value = re.sub(r"[’‘′´`ʹ]", "'", value.replace("\xa0", " "))
    value = re.sub(r"[“”″]|''", '"', value)
    value = re.sub(r"[‐‑–—]", "-", value)
    return re.sub(r"\s+", " ", value).strip()


def category(host: str, product: dict) -> str | None:
    kind, title, tags = (product["product_type"] or "").strip(), text(product["title"]), set(product["tags"])
    low = title.lower()
    if host in PAGE_BRANDS:
        return kind
    if host in TAGS:
        if kind == "second_life":
            return None
        found = next((value for tag, value in TAGS[host].items() if tag in tags), None)
        # Other makers' fins come from their own lists.
        return None if found == "fin" and "gong-galaxy" in host and not title.startswith("GONG") else found
    if host == "loftsails.com" and "Sail" in kind and "Fabric" not in kind and "Mast" not in kind:
        return None if "tekcam" in low else "windsurf_sail"
    if host in ("axisfoils.com", "liftfoils.com") and re.search(r"rear|stab|tail|back wing", low):
        return None
    if host == "chinooksailing.com" and kind == "VAYU":
        return "wing" if re.search(r"aura|fly|vvw|hbar", low) else None
    if host == "neilpryde.com":
        if kind in ("Womens Wetsuits", "Mens Wetsuits", "Warm. Flexible. Full Feeling and Control."):
            return "wetsuit"
        if kind.startswith("Harness"):
            return "harness"
        if kind == "Wing":
            return "wing"
        if "boom" in low:
            return "boom"
        if "sail" in tags or "Sail" in tags:
            return "windsurf_sail"
        return None
    if host == "cabrinha.com":
        if "Hydrofoil" in tags or "hydrofoil" in kind.lower():
            return "foil" if re.search(r"front wing|wing kit|series kit|^domani$|^origin$", low) else None
        for tag, value in (("Parawing", "wing"), ("Wing", "wing"), ("Twin Tip", "kiteboard"), ("Twintip", "kiteboard"),
                           ("Surfboard", "kiteboard"), ("Foilboard", "foil_board")):
            if tag in tags and "harness" not in low:
                return value
        if low.endswith("quest"):
            return "foil_board"
        if low == "unify control system":
            return "bar"
        if "harness" in low or (kind == "ACCESSORIES" and "Harness" in tags):
            return "harness"
        if re.search(r"\b(aer|vision)\b", low):
            return "wing"
        if "Kite" in tags or re.search(r"switchblade|nitro|drifter|moto|contra", low):
            return "kite"
        return "wetsuit" if kind == "WATERWEAR" and re.search(r"suit|steamer|\d/\d", low) else None
    if host == "www.xcelwetsuits.com":
        return "wetsuit" if re.search(r"(FULLSUIT|SPRINGSUIT|WETSUIT|JANE) - NEOPRENE|^(WO)?MENS$|^$", kind) and re.search(r"wetsuit|suit|long john|short j", low) and not re.search(r" uv|\bdive|military", low) else None
    if host == "star-board.com" and kind == "Foil":
        return "foil" if low.endswith("front wing") else None
    if host in ("www.ripcurl.com", "ripcurl.com", "www.billabong.com"):
        return "wetsuit" if re.search(r"wetsuit|steamer|springsuit|fullsuit|\d/\d ?mm", low) else None
    return TYPES.get(host, {}).get(kind)


def wanted(cat: str, title: str) -> bool:
    if re.search(r"^(custom )?order\b|\bsecond\b|2nds?\b|\bblem\b", title, re.I):
        return False
    if re.search(r"\(bells|semi new|\(\d{4,}\)?|\d'\d*\"\d", title, re.I):
        return False  # one single board, or a garbled title
    if cat == "wetsuit":
        return bool(SUIT.search(title)) and not WET_PARTS.search(title)
    if cat == "harness":
        return not re.search(r"\b(spreader|line|lines|hook|strap|pad|leash|buckle|repair|vest|stash|maniac webbing|pack|insert|kids? pants|bar|chest leash)\b", title, re.I)
    # "Pump Foilboard", "MF Bolt" and "Swallow Tail" are products.
    return not PARTS.search(title)


def area_size(value: str) -> dict | None:
    match = re.search(r"\d{1,2}(?:[.,]\d{1,2})?", value)
    number = float(match.group().replace(",", ".")) if match else 0
    if not 0 < number <= 25:
        return None
    return {"label": f"{number:g} m²", "value": number, "unit": "m²"}


def label_size(cat: str, value: str) -> dict | None:
    value = text(value)
    value = re.sub(r"\*?\b(JNR|sold out|new)\b|\*\w+|\((two plus one|\d)\)|- (team:.*|\w+ dims|windsurfing)$|\bcustom dimensions.*", "", value, flags=re.I)
    value = re.sub(r"\([^)]*(cm|\"|class)\)", "", value, flags=re.I)
    if cat == "foil":
        match = re.search(r"\d{2,4}", value)
        value = match.group() if match else ""
    elif cat in BOARD:
        value = re.sub(r"\s*(--|@|\|)\s*", " - ", value)
        value = re.sub(r"(\d)ft\s?(\d+)(in)?", r"\1'\2", value)
        value = re.sub(r"\s*[xX×]\s*(?=\d)", " x ", value)
        value = re.sub(r"(\d)\s*[lL]\b(itres?)?", r"\1 L", value)
        value = re.sub(r"'\s(\d{1,2})(?=[\"\s-]|$)", r"'\1", value)
        value = re.sub(r"(\d) ?cm\b", r"\1", value, flags=re.I) if cat == "kiteboard" else value
        # Always the length first, then the volume.
        value = re.sub(r"^(\d+(?:\.\d+)? L)[\s/-]*(\d+'.*|\d+ ?cm)$", r"\2 - \1", value)
        value = re.sub(r" - (FCS|Futures).*$|\s*/\s*(?=\d+(?:\.\d+)? L)", lambda m: "" if "F" in m.group() else " - ", value)
    elif cat == "mast":
        match = re.search(r"\d{3}", value)
        value = f"{match.group()} cm" if match else ""
    elif cat == "boom":
        match = re.search(r"(\d{3})\s*-\s*(\d{3})", value)
        value = f"{match.group(1)}–{match.group(2)} cm" if match else ""
    elif cat in ("harness", "wetsuit"):
        value = value.split(" / ")[0].strip()
        value = re.sub(r"/(\d?x*[sml]t?)$", lambda m: "/" + m.group(1).upper(), value, flags=re.I)
        if value.lower() in LETTER:
            value = value.upper()
    elif cat == "fin":
        value = re.sub(r"(\d)cm\b", r"\1 cm", value)
        value = {"sml": "S", "med": "M", "lrg": "L", "xsml": "XS", "xlrg": "XL"}.get(value.lower(), value)
    elif cat == "bar":
        value = re.sub(r"\b\dL Complete\b", "", value, flags=re.I)
        value = re.sub(r"(\d) ?cm\b", r"\1 cm", value, flags=re.I)
    value = re.sub(r"\s+", " ", value).strip(" -/,|*")
    return {"label": value[:60]} if value and value.lower() not in ("default title", "one size", "os", "unique", "standard") else None


SIZE_OPTION = re.compile(r"size|gr(ö|oe)sse|größe|taille|dimensions|^variant$|length", re.I)


def options(cat: str, product: dict) -> list[dict]:
    for option in sorted(product["options"], key=lambda item: "size" not in item["name"].lower()):
        if not SIZE_OPTION.search(option["name"]):
            continue
        found = []
        for value in option["values"]:
            value = re.split(r"\s*-\s+(?=[A-Z][a-z])", text(value))[0] if cat in AREA | {"bar"} else value
            size = area_size(value) if cat in AREA else label_size(cat, value)
            if size:
                found.append(size)
        if found:
            return found
    return []


def from_title(cat: str, title: str) -> tuple[str, dict | None]:
    """The size many shops write into the title, and the title without it."""
    if cat in AREA:
        match = re.search(r"\b\d{1,2}[.,]\d{1,2}\b(?:\s?m²?)?|\b\d{1,2}\s?m²?(?=\s|$)", title)
        size = area_size(match.group()) if match else None
    elif cat == "mast":
        match = re.search(r"\b[2-5]\d0\b(?:\s?cm)?", title)
        size = label_size(cat, match.group()) if match else None
    elif cat == "boom":
        match = re.search(r"\(?\b\d{3}\s*-\s*\d{3}\s?(?:cm)?\)?", title)
        size = label_size(cat, match.group().strip("()")) if match else None
    elif cat == "fin":
        match = (re.search(r"\(?\b\d{1,2}(?:\.\d+)?\s?(?:cm\b|\"\)?)", title)
                 or re.search(r"\((XS|S|M|L|XL)\)", title)
                 or re.search(r"\b(Small|Medium|Large)\b", title)
                 or re.search(r"(?<=\s)\d\.\d{1,2}(?=\s|$)(?!\s(?:Large|Medium|Small))", title))
        raw = match.group().strip("()") if match else ""
        raw = WORD_SIZE.get(raw.lower(), raw)
        size = {"label": raw + ('"' if re.fullmatch(r"\d\.\d+", raw) else "")} if raw else None
    elif cat == "harness":
        match = re.search(r"\bSize\s+(X{0,2}S|M|X{0,3}L)\b", title)
        size = {"label": match.group(1)} if match else None
    elif cat == "foil":
        match = re.search(r"\b\d{2,4}b?(?:mm)?\b(?!%)", title)
        size = {"label": match.group().replace("mm", " mm")} if match else None
    elif cat in BOARD:
        full = re.search(r"\d+'\s?\d{0,2}(?:\s\d/\d)?\"?\s*x.*$", title, re.I)
        if full:
            size = label_size(cat, re.split(r",|\|", re.sub(r"\s*\d+ Litres", "", full.group()))[0])
            litres = re.search(r"\b\d{2,3}\s?(?:Litres|L)\b", title[:full.start()] + " " + full.group(), re.I)
            if size and litres and " L" not in size["label"]:
                size["label"] += f" - {litres.group().split('L')[0].split('l')[0].strip()} L"
            before = re.sub(r"\b\d{2,3}\s?L\b", "", title[:full.start()])
            return before, size
        marks = [*re.finditer(r"\b\d{1,2}'\s?\d{0,2}(?:\s\d/\d)?\"?(?=\s|$|,)|\b\d{2,3}(?:\s?L)?\b(?=\s|$)|(?<=AST )(?:XL|L|M|S)$", title)]
        if marks:
            label = " - ".join(re.sub(r"(\d)\s?L$", r"\1 L", mark.group()) for mark in marks[:2])
            for mark in reversed(marks[:2]):
                title = title[:mark.start()] + " " + title[mark.end():]
            return title, {"label": label}
        return title, None
    else:
        return title, None
    return (title[:match.start()] + " " + title[match.end():], size) if size else (title, None)


GENERIC = {
    "foil": r"\b(ultra high mod(ulus)?|high mod|reinforced|solid)\b|\b(carbon )?(hydrofoil|front|semi)?[- ]?(foil )?(wing kit|front wing|front foil|foil kit|foil set|semi[- ]complete|hydrofoil wing|series kit)\b|\bfoil$|\bfront wing\b",
    "foil_board": r"\b(downwind carbon foilboard|inflatable foilboard|foil ?boards?)$|\bcarbon foilboard\b|\bfoilboard\b|\bfoil board$|^wing foil board|^surf foil board|^wing foil board|\bboard$|- \d+ psi max|\bfcd\b",
    "kiteboard": r"\btt board$|\bboard$|^twintip |^kiteboard |\bsurfboard$",
    "surfboard": r"- stock pu$|\s-\s?(fcs ?ii?|futures).*$|\bsurfboard$|^surf (?=[a-z])|(?<=softboard) .*$|\b(24s2|clear|sea|storm|sage)\b.*$",
    "kite": r"\bkite$",
    "windsurf_sail": r"\bsail$|\bsail\b(?= \d| defi)|\bod\b",
    "windsurf_board": r"\b(supwindsurfing|windsurf(ing)?|windfoil)( inflatable)? board$|\d* ?psi\b|\bhp inflatable windsurf|\binflatable$|^wing board|\busa graphics\b",
    "fin": r"\bfcs ii\b|\b(windsurf )?(?<!-)(?<!\d )fins?( set)?( sale)?$|\bsale$|\bwindsurf( center)? fin\b|\bfin set\b|- futures$|^set de d(é|e)rives |^d(é|e)rive |\(single\)|- fcs ii?$",
    "boom": r"\bboom\b|- ergo head$",
    "wing": r"\bwith boom\b|^wing |\bwing$|- (large|small) sizes$|\b(harness|handles)$",
    "bar": r"^barre de kite ",
    "wetsuit": r"\bwetsuit$|(?<=mm) \d+$",
    "harness": r"\s-\s(midnight|ice|palm)$",
}


def model_of(brand: str, cat: str, title: str) -> str:
    # "Session Team" stays, "Airush Airush" does not.
    title = re.sub(rf"^{re.escape(brand)}\b(?!\s+ii\b)[\s:|-]*", "", title, flags=re.I)
    title = re.sub(r"^new ", "", title, flags=re.I)
    if brand in COLOUR_BRANDS and cat != "windsurf_board":
        title = COLOURS.sub(" ", title)
    elif cat in ("surfboard", "windsurf_board"):
        # What follows the dash is the artwork.
        title = re.sub(r"^(.*?\b(?:FutureFlex|PU))\b.*$", r"\1", title.split(" - ")[0])
    for _ in range(2):
        title = re.sub(GENERIC.get(cat, r"(?!)"), " ", title, flags=re.I)
        title = re.sub(r"\(\s*\)|\[\s*\]", " ", title)
        title = re.sub(r"\s+", " ", title).strip(" -–|/,.*:&")
    if title.isupper() and len(title) > 5:
        # Shouted names read badly in a list; short ones and codes stay.
        title = " ".join(word if len(word) <= 4 or word.startswith("EVO") or not word.isalpha() else word.capitalize() for word in title.split())
    return title[:160]


def season_of(title: str) -> tuple[str, str | None]:
    match = re.search(r"\(?(?<!\d)(20[12]\d)(?:\s?[/-]\s?(\d{2,4}))?\b\)?|^S(2\d)\b", title)
    if not match:
        return title, None
    rest = (title[:match.start()] + " " + title[match.end():]).strip()
    if match.group(3):
        return rest, match.group().strip()
    return rest, match.group(1) + (f"/20{match.group(2)[-2:]}" if match.group(2) else "")


def size_order(label: str) -> tuple:
    letters = re.fullmatch(r"([x\d]*[sml])t?", label.lower())
    if letters and letters.group(1) in LETTER:
        return (0, LETTER[letters.group(1)], label)
    feet = re.match(r"(\d+)'\s?(\d*)", label)
    if feet:
        return (1, int(feet.group(1)) * 12 + int(feet.group(2) or 0), label)
    number = re.match(r"\D*(\d+(?:\.\d+)?)", label)
    return (2, float(number.group(1)), label) if number else (3, 0, label)


def load(raw_dir: Path) -> dict[str, dict[int, dict]]:
    shops: dict[str, dict[int, dict]] = collections.defaultdict(dict)
    for path in sorted(raw_dir.glob("*.json")):
        host = path.name.rsplit(".", 2)[0]
        if host not in BRANDS:
            continue
        for product in json.loads(path.read_text(encoding="utf-8")).get("products", []):
            shops[host][product["id"]] = product
    return shops


def known_models(staging: Path) -> set[tuple]:
    """Products already researched with sizes; a second, vaguer entry would double them."""
    found = set()
    for path in staging.glob("*.json"):
        document = json.loads(path.read_text(encoding="utf-8"))
        if not str(document.get("reviewStatus", "")).startswith("accepted"):
            continue
        for record in document["records"]:
            if record.get("size"):
                key = (record["brand"], record.get("category", "kite"), record.get("name", record.get("model", "")).lower())
                found |= {key, (*key, str(record.get("season")))}
    return found


def build(shops: dict, known: set) -> tuple[dict[str, list[dict]], collections.Counter]:
    groups: dict[tuple, dict] = {}
    dropped: collections.Counter = collections.Counter()
    for host, products in shops.items():
        for product in products.values():
            cat = category(host, product)
            if cat is None:
                continue
            brand, title = BRANDS[host], text(product["title"])
            title = re.sub(r"\s*\|\s*Trainer$", "", title)
            if "gong-galaxy" in host:
                brand, _, title = title.partition(" | ")
                brand = {"Sisstr": "Sisstrevolution"}.get(brand, brand)
                title = re.sub(r" - (Pro|Perf|Team).*Series$|\b(Homme|Femme|Garçon|Fille)\b", lambda m: {"Homme": "Men", "Femme": "Women", "Garçon": "Boys", "Fille": "Girls"}.get(m.group(), ""), title)
                for french, english in (("Combinaison Intégrale", "Fullsuit"), ("Shorty à Manches Courtes", "Shorty"), ("Shorty à Manches Longues", "Longarm Shorty"), ("Combinaison", "Suit"), ("Sans Manches", "Sleeveless"), ("Suit Integrale", "Fullsuit")):
                    title = title.replace(french, english)
            elif host == "chinooksailing.com" and title.startswith("Vayu"):
                brand, title = "Vayu", title[5:]
            elif host == "star-board.com" and title.startswith("Drake"):
                brand, title = "Drake", title[6:]
            elif host in ("unifiber.net", "exocet-original.com") and re.match(r"Link|Nano|Cross|Scross|RS V|RF Foil|Xwave|Breeze|Windsurfer LT|Free Wing|Zypher|RPM", title):
                brand = "Exocet"
            elif host == "www.tahesport.com":
                title = re.sub(r"^Mast (?=[A-Z])", "", title.split(" | ")[0])
                if "skiff" in title.lower():
                    continue  # a dinghy
            elif host == "www.xcelwetsuits.com":
                title = re.sub(r"( w/ ?Ankle Zips)? sizes .*$", "", title.split(" - ")[0])
            elif host == "www.c-skins.com":
                title = re.sub(r"(\d):(\d)", r"\1/\2", title).title().replace("C-Skins ", "").replace("Mm", "mm")
            elif "oneill" in host or host == "pyzelsurfboards.com":
                parts = title.split(" | ")
                title = " ".join(parts[:2]) if host == "pyzelsurfboards.com" else parts[0]
            title = re.sub(r"\s+", " ", EXTRAS.sub("", title)).strip()
            if not title or not wanted(cat, title):
                dropped[(host, cat)] += 1
                continue
            title, season = season_of(title)
            sizes = options(cat, product)
            if cat in ("fin", "boom", "surfboard") or not sizes:
                rest, size = from_title(cat, title)
                if size or not sizes:
                    title, sizes = rest, sizes or ([size] if size else [])
            match = re.fullmatch(r"(Sonar [A-Z]{1,2})(\d{3,4})(.*)", title.replace(" Front Wing", "").replace(" Front wing", "")) if cat == "foil" else None
            if match:
                title, sizes = match.group(1) + " " + match.group(3), [{"label": match.group(2)}]
            if cat == "foil":
                title = re.sub(r"(\bKite) \d{3}, .*$", r"\1", title)
            model = model_of(brand, cat, title)
            if cat == "bar" and not re.search(r"\bbar\b|control system|liner|joystick|sentry", title, re.I):
                dropped[(host, cat)] += 1
                continue
            if not model or (cat in AREA | {"foil"} and not sizes):
                dropped[(host, cat)] += 1
                continue
            key = (brand, cat, model.lower())
            if key in known and season is None or (*key, season) in known:
                dropped[("known", cat)] += 1
                continue
            entry = groups.setdefault((brand, cat, model.lower(), season), {
                "brand": brand, "category": cat, "name": model, "season": season or "Unknown", "sizes": {},
                "source": product.get("url") or f"https://{host}/products/{product['handle']}",
            })
            for size in sizes:
                entry["sizes"].setdefault(size["label"], size)
    seasons: dict[tuple, set] = collections.defaultdict(set)
    for (brand, cat, model, season), entry in groups.items():
        # "5'2" next to "5'2 - 25 L" is the same board said less exactly.
        labels = list(entry["sizes"])
        for label in labels:
            if any(other.startswith((label + " ", label + '" ')) for other in labels):
                del entry["sizes"][label]
        if season:
            seasons[brand, cat, model].update(label.split(" - ")[0] for label in entry["sizes"])
    for key in [key for key, entry in groups.items() if key[3] is None and key[:3] in seasons]:
        # The undated copy of a dated model adds nothing.
        if {label.split(" - ")[0] for label in groups[key]["sizes"]} <= seasons[key[:3]]:
            del groups[key]
    by_category: dict[str, list[dict]] = collections.defaultdict(list)
    for entry in sorted(groups.values(), key=lambda item: (item["brand"].lower(), item["name"].lower(), item["season"])):
        year = re.match(r"20\d\d", entry["season"])
        record = {key: entry[key] for key in ("brand", "category", "name", "season")}
        if entry["category"] == "fin":
            record["subtype"] = "surf" if entry["brand"] in ("FCS", "Futures", "GONG") else "windsurf"
        if year:
            record["modelYear"] = int(year.group())
        # Without a stated size the product can still be picked.
        record["sizes"] = sorted(entry["sizes"].values(), key=lambda size: size_order(size["label"])) or [{"label": "Standard"}]
        record["source"] = {"url": entry["source"], "title": f"{entry['brand']} {entry['name']}"[:300], "type": "retailer" if "gong-galaxy" in entry["source"] and entry["brand"] != "GONG" else "manufacturer_page"}
        record["claims"] = [{"field": "catalogue_presence", "value": "listed", "status": "review"}]
        by_category[entry["category"]].append(record)
    return by_category, dropped


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("raw", type=Path)
    parser.add_argument("out", type=Path)
    parser.add_argument("--checked", required=True, help="when the lists were read, ISO with timezone")
    parser.add_argument("--known", type=Path, default=Path("research/gear/staging"))
    args = parser.parse_args()
    by_category, dropped = build(load(args.raw), known_models(args.known))
    args.out.mkdir(parents=True, exist_ok=True)
    for cat, records in sorted(by_category.items()):
        path = args.out / f"makers-{cat.replace('_', '-')}-{args.checked[:10]}.json"
        lines = ",\n    ".join(json.dumps(record, ensure_ascii=False) for record in records)
        path.write_text(
            "{\n"
            '  "reviewStatus": "needs_review",\n'
            f'  "checkedAt": {json.dumps(args.checked)},\n'
            '  "rights": "Facts only (brand, model, season, sizes) from public product lists; no imagery or texts copied.",\n'
            f'  "records": [\n    {lines}\n  ]\n}}\n', encoding="utf-8")
        print(f"{cat:15} {len(records):5} models {sum(len(r['sizes']) for r in records):6} sizes  {len({r['brand'] for r in records}):3} brands")
    print("left out:", sum(dropped.values()))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
