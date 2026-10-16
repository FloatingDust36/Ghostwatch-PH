# Map styles

The basemap styles in `public/map-styles/` are generated, not hand-edited. To change the look, edit
`make_styles.py` and run `pnpm map-styles` from `apps/web`.

- `bright-upstream.json`: a pinned copy of OpenFreeMap's Bright style
  (`https://tiles.openfreemap.org/styles/bright`). Re-download it only on purpose.
- `make_styles.py`: removes clutter (shop icons, road shields, one-way arrows), mutes land-use
  colors, delays street names, and derives the dark version.

Tiles come from [OpenFreeMap](https://openfreemap.org/). The Bright style derives from the
OpenMapTiles OSM Bright style: code BSD-3-Clause, design CC BY 4.0
([license](https://github.com/openmaptiles/osm-bright-gl-style/blob/master/LICENSE.md)). Map data
© OpenStreetMap contributors. The map credits OpenMapTiles and OpenStreetMap in its corner, as the
license requires; the About panel links the full credits.
