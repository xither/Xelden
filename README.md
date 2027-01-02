# Xelden

Xelden is a local-first Elden Ring collection tracker built from Fextralife wiki categories and interactive-map markers. It covers the Overland, Underground, Ashen Capital, and Realm of Shadow maps.

## Features

- Check off weapons, shields, armor, ashes of war, sorceries, incantations, spirit ashes, talismans, cookbooks, gestures, runes, upgrades, key items, materials, and consumables.
- Search and filter by category, source group, map, region, subarea, Site of Grace, and collected status.
- Sort by name or group, with headings for weapon classes, shield types, armor slots and sets, spell schools, and cookbook families.
- Plan pickup runs grouped by **region → area → grace**.
- Use explicit grace names from wiki directions when available; otherwise fall back to the nearest mapped grace.
- Optionally order pickups with a straight-line nearest-neighbor suggestion.
- Keep progress in browser local storage, with JSON export/import for backups.
- Open the original Fextralife item or map page from every entry.

The app has no runtime dependencies, accounts, tracking, or backend. Progress never leaves the browser unless you export it.

## Phone preview

**[Open Xelden on your phone](https://xither.github.io/Xelden/)**. The GitHub Pages workflow tests and builds the app before deploying it. Progress is stored in the browser on each device; use JSON export/import to move a collection between devices.

## Run locally

Serve the repository through a loopback-only static server:

```bash
python3 -m http.server 8080 --bind 127.0.0.1
```

Open `http://127.0.0.1:8080`.

## Verify and build

Node.js 22 or newer is sufficient; there are no npm packages to install.

```bash
npm test
npm run validate:data
npm run build
```

The production site is written to `dist/` and can be hosted on any static web host.

## Refresh the Fextralife dataset

The generated `data/tracker.json` is committed so normal users do not need Python or network access. To regenerate it, install Python 3, curl, and the development dependencies:

```bash
python3 -m pip install -r requirements-dev.txt
npm run import:data
```

The importer:

1. Reads all four Fextralife interactive maps and the Sites of Grace index.
2. Reads complete wiki category membership and batched item wikitext.
3. Parses the Gestures index directly because its entries are not MediaWiki category members.
4. Joins items using exact map-marker IDs, canonical wiki URLs, and conservative name aliases.
5. Preserves weapon classes, shield types, armor slots and sets, spell schools, and cookbook families as source-backed groups.
6. Rejects incompatible cross-links instead of assigning a marker to the wrong item.
7. Keeps stackable pickups such as seeds, tears, fragments, and materials as separate checkable entries.
8. Prefers graces explicitly named in acquisition directions, then uses straight-line proximity to the nearest grace on the same map.

Wiki-only purchases, quest rewards, and random drops remain in the collection with their written directions and are labeled as having no exact map pin. Nearest-grace grouping and suggested ordering are planning aids, not actual in-game pathfinding; always check the linked directions for vertical layout, encounters, and quest requirements.

## Project structure

- `index.html` — accessible app shell.
- `src/app.js` — rendering, filters, local progress, and import/export.
- `src/tracker.js` — pure filtering, progress, run-grouping, and routing functions.
- `src/styles.css` — responsive dark UI.
- `scripts/import_fextralife.py` — reproducible data importer.
- `scripts/validate-data.mjs` — dataset integrity checks.
- `scripts/build.mjs` — static production build.
- `tests/` — routing, filtering, progress, and real-data regression tests.

## Source and attribution

Item names, acquisition directions, regions, graces, and map markers come from the [Fextralife Elden Ring Wiki](https://eldenring.wiki.fextralife.com/), including its [Interactive Map](https://eldenring.wiki.fextralife.com/Interactive_Map) and [Sites of Grace index](https://eldenring.wiki.fextralife.com/Sites_of_Grace). Fextralife describes its wiki contributions as covered by a [custom license](https://fextralife.com/wiki-license/). Source links are preserved throughout the app.

Elden Ring and related game content belong to FromSoftware, Inc. and Bandai Namco Entertainment. Xelden is an unofficial, non-commercial fan project and is not affiliated with or endorsed by them or Fextralife.
