"""Build GhostWatch's basemap styles from a pinned copy of OpenFreeMap's Bright style.

Writes to ../public/map-styles/:
    bright-quiet.json           light mode: Bright with the clutter removed
    bright-dark.json            dark mode: the same, recolored to the app's dark palette
    bright-quiet-streets.json   light mode for the report form: with roads and OpenStreetMap's
    bright-dark-streets.json    place and street names, for pinning the exact spot (and dark)
All show only the Philippines: other countries are painted over in the sea color.

Run from apps/web: pnpm map-styles
"""

import colorsys
import copy
import json
import re
from pathlib import Path

HERE = Path(__file__).parent
UPSTREAM = HERE / "bright-upstream.json"  # https://tiles.openfreemap.org/styles/bright, pinned
MASK = HERE / "ph-mask.geojson"  # everything outside the Philippines (built by make_mask.py)
OUT = HERE.parent / "public" / "map-styles"

# Clutter that doesn't help anyone find a project: shop/transit icons, one-way arrows, road shields.
REMOVE = {
    "poi_r1",
    "poi_r7",
    "poi_r20",
    "poi_transit",
    "road_oneway",
    "road_oneway_opposite",
    "highway-shield-non-us",
    "highway-shield-us-interstate",
    "road_shield_us",
    # Small waterways (streams, canals, drains) and every water name; rivers and the sea stay.
    "waterway_tunnel",
    "waterway-other",
    "waterway-other-intermittent",
    "waterway-stream-canal",
    "waterway-stream-canal-intermittent",
    "waterway_line_label",
    "water_name_point_label",
    "water_name_line_label",
    # Names that aren't one of the app's levels (country, region, province, city or municipality,
    # barangay): islands, sitios, hamlets, neighbourhoods, and airports. Airport grounds stay.
    "label_other",
    "airport",
    # OpenStreetMap's own boundary lines: the app draws the borders of the level in view itself
    # (NAMRIA's, apps/web/src/map/LevelBorders.tsx).
    "boundary_2",
    "boundary_3",
    "boundary_disputed",
    # Ferry routes: not infrastructure, and where they overlap they make the sea noisy.
    "ferry",
}
# OpenStreetMap's place names: the map names the places of each level itself, from PSA's names in
# NAMRIA's borders (ADR 0040, apps/web/src/map/placeLabels.ts). The report form keeps them, with the
# roads, to pin the exact spot.
OSM_PLACE_NAMES = {
    "label_village",
    "label_town",
    "label_state",
    "label_city",
    "label_city_capital",
    "label_country_1",
    "label_country_2",
    "label_country_3",
}
# Colored land-use patches, toned down to soft hints.
MUTE = {"landuse-commercial", "landuse-industrial", "landuse-hospital", "landuse-school"}
MUTE_SATURATION = 0.35


# Roads are left out entirely, with their bridges, tunnels, piers, and names: the columns are the
# subject, and place names, water, and parks are enough to find your way. Railways and airport
# grounds stay.
def is_road(layer_id: str) -> bool:
    if "railway" in layer_id:
        return False
    return layer_id.startswith(("highway", "bridge-", "tunnel-", "road_"))


# Dark palette (docs/design.md)
DARK_BG = "#121b2b"
DARK_WATER = "#1c3a5e"
DARK_HALO = "rgba(18,27,43,0.85)"
ROAD = re.compile(r"road|highway|street|bridge|tunnel|motorway|path|track")


def parse(color):
    """Parse a style color into (hue, lightness, saturation, alpha), all 0-1; None if not a color."""
    color = color.strip()
    if color.startswith("#"):
        hexa = color[1:]
        if len(hexa) in (3, 4):
            hexa = "".join(ch * 2 for ch in hexa)
        r, g, b = (int(hexa[i : i + 2], 16) / 255 for i in (0, 2, 4))
        alpha = int(hexa[6:8], 16) / 255 if len(hexa) == 8 else 1.0
        return colorsys.rgb_to_hls(r, g, b) + (alpha,)
    match = re.match(r"(rgba?|hsla?)\(([^)]*)\)", color)
    if not match:
        return None
    kind, parts = match.group(1), [p.strip() for p in match.group(2).split(",")]
    alpha = float(parts[3]) if len(parts) == 4 else 1.0
    if kind.startswith("rgb"):
        r, g, b = (float(p) / 255 for p in parts[:3])
        return colorsys.rgb_to_hls(r, g, b) + (alpha,)
    hue = float(parts[0]) / 360
    sat, lum = float(parts[1].rstrip("%")) / 100, float(parts[2].rstrip("%")) / 100
    return (hue, lum, sat, alpha)


def fmt(hue, lum, sat, alpha):
    return f"hsla({hue * 360:.0f},{sat * 100:.0f}%,{lum * 100:.0f}%,{alpha:.2f})"


def map_colors(value, fn):
    """Apply fn to every color string inside a paint value, including inside expressions."""
    if isinstance(value, str):
        parsed = parse(value)
        return fmt(*fn(*parsed)) if parsed else value
    if isinstance(value, list):
        return [map_colors(v, fn) for v in value]
    return value


def quiet(style, streets=False):
    """Bright without the clutter; with streets, it keeps roads and OpenStreetMap's place names."""
    style = copy.deepcopy(style)
    remove = REMOVE if streets else REMOVE | OSM_PLACE_NAMES
    style["layers"] = [
        layer
        for layer in style["layers"]
        if layer["id"] not in remove and (streets or not is_road(layer["id"]))
    ]
    for layer in style["layers"]:
        if layer["id"] in MUTE:
            paint = layer["paint"]
            paint["fill-color"] = map_colors(
                paint["fill-color"],
                lambda hue, lum, sat, alpha: (hue, lum, sat * MUTE_SATURATION, alpha),
            )
    return style


def dark_color(role):
    def fn(hue, lum, sat, alpha):
        if sat < 0.15:  # neutrals: pull toward the app's navy greys
            hue, sat = 218 / 360, 0.22
        else:
            sat *= 0.75
        if role == "text":
            lum = 0.86 - lum * 0.4
        elif role == "road":
            if sat > 0.3:  # colored main roads: dim and muted, like streetlights at night
                lum, sat = 0.30, sat * 0.6
            else:
                lum = max(0.13 + (1 - lum) * 0.62, 0.27)
        elif role == "casing":
            lum = 0.17
        else:
            lum = 0.13 + (1 - lum) * 0.62
        return hue, lum, sat, alpha

    return fn


def darken(style):
    style = copy.deepcopy(style)
    for layer in style["layers"]:
        layer_id, paint = layer["id"], layer.get("paint", {})
        for key, value in list(paint.items()):
            if not key.endswith("color"):
                continue
            if layer["type"] == "background":
                paint[key] = DARK_BG
            elif layer_id.startswith("water") and layer["type"] == "fill":
                paint[key] = DARK_WATER
            elif key == "text-halo-color":
                paint[key] = DARK_HALO
            elif key in ("text-color", "icon-color"):
                paint[key] = map_colors(value, dark_color("text"))
            elif layer["type"] == "line" and ROAD.search(layer_id):
                role = "casing" if "casing" in layer_id else "road"
                paint[key] = map_colors(value, dark_color(role))
            else:
                paint[key] = map_colors(value, dark_color("fill"))
    return style


# The two looks (ADR 0040): paint set last, by layer id. Light, "data forward": a quiet warm-grey
# land and clearly sea-blue water, so the columns are the brightest things on screen. Dark, "night
# watch": navy land and a near-black sea, so flagged columns glow.
LOOKS = {
    "light": [
        (r"^background$", {"background-color": "#f2f0eb"}),
        (r"^landuse-", {"fill-opacity": 0.25}),
        (r"^(park|landcover-grass|landcover-grass-park)$", {"fill-color": "#e2e8d6"}),
        (r"^landcover-wood$", {"fill-color": "#dde5cf", "fill-opacity": 0.6}),
        (r"^(water|water-intermittent)$", {"fill-color": "#bcd4ee"}),
        (r"^waterway", {"line-color": "#a9c6e8"}),
        (r"^building", {"fill-color": "#e8e4dc"}),
    ],
    "dark": [
        (r"^background$", {"background-color": "#0e1b36"}),
        (r"^landuse-", {"fill-opacity": 0.08}),
        (
            r"^(park|landcover-grass|landcover-grass-park|landcover-wood)$",
            {"fill-color": "#12234a", "fill-opacity": 0.6},
        ),
        (r"^(water|water-intermittent)$", {"fill-color": "#050c1d"}),
        (r"^waterway", {"line-color": "#0c1a38"}),
        (r"^building", {"fill-color": "#162a52"}),
    ],
}


def look(style, name):
    """Paint the style in one of the two looks (LOOKS)."""
    style = copy.deepcopy(style)
    for layer in style["layers"]:
        for pattern, paint in LOOKS[name]:
            if re.search(pattern, layer["id"]):
                layer["paint"] = {**layer.get("paint", {}), **paint}
    return style


def only_philippines(style):
    """Paint everything outside the Philippines in the style's own sea color, above all layers."""
    style = copy.deepcopy(style)
    water = next(layer for layer in style["layers"] if layer["id"] == "water")
    style["sources"]["outside-philippines"] = {
        "type": "geojson",
        "data": json.loads(MASK.read_text(encoding="utf-8")),
    }
    style["layers"].append(
        {
            "id": "outside-philippines",
            "type": "fill",
            "source": "outside-philippines",
            "paint": {"fill-color": water["paint"]["fill-color"], "fill-antialias": False},
        }
    )
    return style


def both_looks(upstream, streets, suffix):
    """The light and the dark style, named by file."""
    light = quiet(upstream, streets)
    light["name"] = f"GhostWatch Bright Quiet{suffix} (derived from OpenFreeMap Bright)"
    dark = darken(light)
    dark["name"] = f"GhostWatch Bright Dark{suffix} (derived from OpenFreeMap Bright)"
    light, dark = look(light, "light"), look(dark, "dark")
    return only_philippines(light), only_philippines(dark)


def main():
    upstream = json.loads(UPSTREAM.read_text(encoding="utf-8"))
    light, dark = both_looks(upstream, streets=False, suffix="")
    light_streets, dark_streets = both_looks(upstream, streets=True, suffix=" Streets")
    OUT.mkdir(parents=True, exist_ok=True)
    for name, style in (
        ("bright-quiet.json", light),
        ("bright-dark.json", dark),
        ("bright-quiet-streets.json", light_streets),
        ("bright-dark-streets.json", dark_streets),
    ):
        (OUT / name).write_text(json.dumps(style, ensure_ascii=False), encoding="utf-8")
        print(f"{name}: {len(style['layers'])} layers (upstream: {len(upstream['layers'])})")


if __name__ == "__main__":
    main()
