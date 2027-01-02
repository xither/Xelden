#!/usr/bin/env python3

import argparse
import html
import json
import math
import re
import subprocess
import time
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote, unquote, urljoin, urlparse

import json5
from bs4 import BeautifulSoup

BASE_URL = "https://eldenring.wiki.fextralife.com/"
ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "data" / "tracker.json"

MAP_PAGES = [
    {"id": "overland", "name": "Overland", "page": "Interactive_Map"},
    {"id": "underground", "name": "Underground", "page": "Subcontent:Underground_Map"},
    {"id": "ashen-capital", "name": "Ashen Capital", "page": "Subcontent:Ashen_Capital_Map"},
    {"id": "realm-of-shadow", "name": "Realm of Shadow", "page": "Subcontent:Realm_Of_Shadow_Map"},
]

CATEGORY_CONFIG = {
    "weapons": {"root": "Weapons", "mode": "containers", "exclude": {"Damage Types", "Paired Weapons"}},
    "shields": {"root": "Shields", "mode": "containers", "extra": {"Thrusting Shields"}},
    "armor": {
        "root": "Armor",
        "mode": "mixed",
        "containers": {"Chest Armor", "Gauntlets", "Helms", "Leg Armor"},
        "exclude": {"Altered Armor"},
    },
    "ashes-of-war": {
        "root": "Ashes_of_War",
        "mode": "direct",
        "exclude": {"Lost Ashes of War", "Rebirth Monuments"},
    },
    "sorceries": {"root": "Sorceries", "mode": "suffix", "suffix": "Sorceries"},
    "incantations": {"root": "Incantations", "mode": "suffix", "suffix": "Incantations"},
    "spirit-ashes": {"root": "Spirit_Ashes", "mode": "direct"},
    "talismans": {"root": "Talismans", "mode": "direct"},
    "cookbooks": {"root": "Cookbooks", "mode": "direct"},
    "great-runes": {"root": "Great_Runes", "mode": "direct"},
    "whetblades": {"root": "Whetblades", "mode": "direct"},
    "remembrances": {"root": "Remembrances", "mode": "direct"},
}

CATEGORY_DETAILS = {
    "weapons": ("Weapons", "Gear"),
    "shields": ("Shields", "Gear"),
    "armor": ("Armor", "Gear"),
    "talismans": ("Talismans", "Gear"),
    "spirit-ashes": ("Spirit Ashes", "Magic & spirits"),
    "revered-spirit-ashes": ("Revered Spirit Ashes", "Magic & spirits"),
    "ashes-of-war": ("Ashes of War", "Magic & spirits"),
    "lost-ashes": ("Lost Ashes of War", "Magic & spirits"),
    "sorceries": ("Sorceries", "Magic & spirits"),
    "incantations": ("Incantations", "Magic & spirits"),
    "spells": ("Other Spells", "Magic & spirits"),
    "cookbooks": ("Cookbooks", "Collectibles"),
    "crystal-tears": ("Crystal Tears", "Upgrades"),
    "golden-seeds": ("Golden Seeds", "Upgrades"),
    "sacred-tears": ("Sacred Tears", "Upgrades"),
    "scadutree-fragments": ("Scadutree Fragments", "Upgrades"),
    "memory-stones": ("Memory Stones", "Upgrades"),
    "whetblades": ("Whetblades", "Upgrades"),
    "great-runes": ("Great Runes", "Key items"),
    "gestures": ("Gestures", "Key items"),
    "remembrances": ("Remembrances", "Key items"),
    "miquella-cross": ("Miquella's Cross", "Key items"),
    "maps": ("Area Maps", "Key items"),
    "key-items": ("Other Key Items", "Key items"),
    "consumables": ("Consumables", "Materials & consumables"),
    "crafting-materials": ("Crafting Materials", "Materials & consumables"),
    "upgrade-materials": ("Upgrade Materials", "Materials & consumables"),
}

PICKUP_CATEGORIES = {
    "revered-spirit-ashes",
    "lost-ashes",
    "crystal-tears",
    "golden-seeds",
    "sacred-tears",
    "scadutree-fragments",
    "memory-stones",
    "miquella-cross",
    "maps",
    "key-items",
    "consumables",
    "crafting-materials",
    "upgrade-materials",
}


def fetch_text(url, params=None):
    command = ["curl", "-L", "--fail", "--retry", "2", "--max-time", "120", "-sS"]
    if params:
        command.append("--get")
        for key, value in params.items():
            command.extend(["--data-urlencode", f"{key}={value}"])
    command.append(url)
    result = subprocess.run(command, capture_output=True, text=True)
    if result.returncode:
        raise RuntimeError(f"Request failed for {url}: {result.stderr.strip()}")
    time.sleep(0.1)
    return result.stdout


def api_query(params):
    query = {"action": "query", "format": "json", "formatversion": "2", **params}
    data = json.loads(fetch_text(urljoin(BASE_URL, "api.php"), query))
    if data.get("error"):
        raise RuntimeError(data["error"])
    return data


def category_members(category):
    members = []
    continuation = {}
    while True:
        params = {
            "list": "categorymembers",
            "cmtitle": f"Category:{category}",
            "cmnamespace": "0",
            "cmlimit": "500",
            **continuation,
        }
        data = api_query(params)
        members.extend(data.get("query", {}).get("categorymembers", []))
        if "continue" not in data:
            return members
        continuation = data["continue"]


def cookbook_family(title):
    return re.sub(r"\s*[(\[]\d+[)\]]\s*$", "", title).strip()


def wiki_titles():
    titles = defaultdict(list)
    groups = defaultdict(lambda: defaultdict(set))

    def add(category, title, group=None):
        titles[category].append(title)
        if group:
            groups[category][normalize_name(title)].add(group)

    for category, config in CATEGORY_CONFIG.items():
        root_members = category_members(config["root"])
        root_titles = [member["title"] for member in root_members]
        excluded = config.get("exclude", set())
        mode = config["mode"]
        if mode == "direct":
            for title in root_titles:
                if title not in excluded:
                    add(category, title, cookbook_family(title) if category == "cookbooks" else None)
            continue
        if mode == "containers":
            containers = [title for title in root_titles if title not in excluded]
            containers.extend(config.get("extra", set()))
            for container in dict.fromkeys(containers):
                target = "shields" if container == "Thrusting Shields" else category
                for member in category_members(container):
                    add(target, member["title"], container)
            continue
        if mode == "suffix":
            containers = {title for title in root_titles if title.endswith(config["suffix"])}
        else:
            containers = config.get("containers", set())
        direct_group = None
        if category == "armor":
            direct_group = "Armor Sets"
        for title in root_titles:
            if title not in containers and title not in excluded:
                add(category, title, direct_group)
        for container in sorted(containers):
            for member in category_members(container):
                add(category, member["title"], container)
    title_result = {category: list(dict.fromkeys(values)) for category, values in titles.items()}
    group_result = {category: dict(values) for category, values in groups.items()}
    return title_result, group_result


def clean_wikitext(value):
    text = re.sub(r"<vnquerylink\b[^>]*>.*?</vnquerylink>", " ", value, flags=re.I | re.S)
    text = re.sub(r"<ref\b[^>]*>.*?</ref>", " ", text, flags=re.I | re.S)
    text = re.sub(r"\[\[(?:File|Image):.*?\]\]", " ", text, flags=re.I | re.S)
    previous = None
    while previous != text:
        previous = text
        text = re.sub(r"\[\[[^\]|]+\|([^\]]+)\]\]", r"\1", text)
        text = re.sub(r"\[\[([^\]|]+)\]\]", r"\1", text)
    text = re.sub(r"\{\{[^{}]*\}\}", " ", text)
    text = re.sub(r"<br\s*/?>", " ", text, flags=re.I)
    text = re.sub(r"<[^>]+>", " ", text)
    text = re.sub(r"'{2,5}", "", text)
    text = re.sub(r"(?m)^\s*[*#:;]+\s*", "", text)
    return re.sub(r"\s+", " ", html.unescape(text)).strip()


def location_section(wikitext):
    heading = re.search(r"(?im)^.*(?:Location in Elden Ring|Where to Find .*Elden Ring).*$", wikitext)
    if not heading:
        return ""
    remainder = wikitext[heading.end():]
    next_heading = re.search(r"(?im)^<htmltag\b|^==+[^=].*==+\s*$", remainder)
    if next_heading:
        remainder = remainder[:next_heading.start()]
    return remainder


def location_text(wikitext):
    return clean_wikitext(location_section(wikitext))


def spell_group(wikitext):
    match = re.search(r"(?im)^\s*\|\s*spelltype\s*=\s*(.+)$", wikitext)
    if not match:
        return None
    value = match.group(1).strip()
    link = re.search(r"\[\[([^\]|]+)(?:\|[^\]]+)?\]\]", value)
    return link.group(1).strip() if link else clean_wikitext(value)


def marker_keys(wikitext):
    map_ids = {
        match.group(1): match.group(2).strip()
        for match in re.finditer(r"\|\s*mapid(\d+)\s*=\s*([^\s|}]+)", wikitext, re.I)
    }
    marker_ids = {
        match.group(1): match.group(2).strip()
        for match in re.finditer(r"\|\s*markerid(\d+)\s*=\s*(\d+)", wikitext, re.I)
    }
    keys = []
    for index, map_id in map_ids.items():
        if index in marker_ids:
            keys.append((map_id, marker_ids[index]))
    section = location_section(wikitext)
    for match in re.finditer(r"mapId=([\w-]+)&(?:amp;)?markerId=(\d+)", section, re.I):
        keys.append((match.group(1), match.group(2)))
    return list(dict.fromkeys(keys))


def fetch_wiki_items(titles_by_category, groups_by_category):
    items = {}
    for category, titles in titles_by_category.items():
        category_groups = groups_by_category.get(category, {})
        for offset in range(0, len(titles), 30):
            batch = titles[offset:offset + 30]
            if not batch:
                continue
            data = api_query({
                "prop": "revisions|info",
                "rvprop": "content",
                "rvslots": "main",
                "inprop": "url",
                "redirects": "1",
                "titles": "|".join(batch),
            })
            query = data.get("query", {})
            alias_pairs = []
            for relation in ("normalized", "redirects"):
                for mapping in query.get(relation, []):
                    alias_pairs.append((normalize_name(mapping["from"]), normalize_name(mapping["to"])))
            for page in query.get("pages", []):
                if page.get("missing") or not page.get("revisions"):
                    continue
                page_id = page["pageid"]
                page_key = normalize_name(page["title"])
                source_keys = {page_key}
                for _ in range(3):
                    for from_key, to_key in alias_pairs:
                        if to_key in source_keys:
                            source_keys.add(from_key)
                slot = page["revisions"][0]["slots"]["main"]
                wikitext = slot.get("content") or slot.get("*") or ""
                item = items.setdefault(page_id, {
                    "id": f"wiki:{page_id}",
                    "name": page["title"],
                    "wikiUrl": page.get("fullurl") or f"{BASE_URL}{quote(page['title'].replace(' ', '_'))}",
                    "categories": set(),
                    "groups": set(),
                    "locationText": "",
                    "markerKeys": [],
                })
                item["categories"].add(category)
                for source_key in source_keys:
                    item["groups"].update(category_groups.get(source_key, set()))
                if category in {"sorceries", "incantations"}:
                    group = spell_group(wikitext)
                    if group:
                        item["groups"].add(group)
                if not item["locationText"]:
                    item["locationText"] = location_text(wikitext)
                item["markerKeys"] = list(dict.fromkeys(item["markerKeys"] + marker_keys(wikitext)))
    return items


def fetch_gesture_items():
    page_url = urljoin(BASE_URL, "Gestures")
    soup = BeautifulSoup(fetch_text(page_url), "html.parser")
    content = soup.find("div", class_="mw-parser-output") or soup
    start = next(
        (heading for heading in content.find_all(["h2", "h3"]) if "All Gestures" in heading.get_text()),
        None,
    )
    if not start:
        return []
    items = []
    for element in start.next_elements:
        name = getattr(element, "name", None)
        if name == "h3" and element is not start and "Gesture" not in element.get_text():
            break
        if name != "h4":
            continue
        gesture_name = re.sub(r"\s+", " ", element.get_text(" ", strip=True)).strip()
        parent = element.parent
        if not gesture_name or not parent:
            continue
        descriptions = [plain_html(str(paragraph)) for paragraph in parent.find_all("p")]
        parent_html = html.unescape(str(parent))
        keys = [
            (match.group(1), match.group(2))
            for match in re.finditer(r"mapId=(vm[0-9a-f]+)&markerId=(\d+)", parent_html)
        ]
        fragment = element.get("id") or re.sub(r"[^a-z0-9]+", "-", gesture_name.lower()).strip("-")
        item_id = f"gesture:{fragment}"
        items.append({
            "id": item_id,
            "name": gesture_name,
            "wikiUrl": f"{page_url}#{fragment}",
            "categories": {"gestures"},
            "groups": set(),
            "locationText": " ".join(value for value in descriptions if value),
            "markerKeys": keys,
        })
    return items


def parse_map_config(text, map_id):
    start = text.index("{", text.index("new ValnetMap"))
    load_index = text.index(f'window["{map_id}"].load();', start)
    end = text.rfind("});", start, load_index)
    if end < 0:
        raise ValueError(f"Could not find map config for {map_id}")
    object_text = text[start:end + 1]
    object_text = re.sub(r":\s*undefined(?=\s*[,}\n])", ": null", object_text)
    return json5.loads(object_text)


def layer_labels(layers):
    labels = {}
    def visit(items):
        for layer in items:
            labels[layer["uid"]] = layer.get("label", "")
            visit(layer.get("layers", []))
    visit(layers)
    return labels


def plain_html(value):
    if not value:
        return ""
    return BeautifulSoup(value, "html.parser").get_text(" ", strip=True)


def fetch_map(map_definition):
    page_url = f"{BASE_URL}{map_definition['page']}"
    page = fetch_text(page_url)
    map_match = re.search(r"data-valnet-map-id=[\"'](vm[0-9a-f]+)[\"']", page)
    if not map_match:
        raise ValueError(f"No map ID found on {page_url}")
    source_map_id = map_match.group(1)
    frame_url = urljoin(BASE_URL, f"extensions/ValnetMap/frame.php?mapId={source_map_id}&fexMapLayout=1")
    frame = fetch_text(frame_url)
    script_match = re.search(
        rf"<script[^>]+src=[\"']([^\"']*/file/eldenring/{re.escape(source_map_id)}\.js[^\"']*)[\"']",
        frame,
    )
    if not script_match:
        raise ValueError(f"No map data script found for {source_map_id}")
    script_url = urljoin(BASE_URL, html.unescape(script_match.group(1)))
    config = parse_map_config(fetch_text(script_url), source_map_id)
    labels = layer_labels(config.get("layers", []))
    map_info = {
        "id": map_definition["id"],
        "name": map_definition["name"],
        "sourceMapId": source_map_id,
        "subtitle": config.get("header", {}).get("subtitle", map_definition["name"]),
        "url": page_url,
    }
    markers = []
    for marker in config.get("markers", []):
        popup = marker.get("popup") or {}
        name = re.sub(r"\s+", " ", popup.get("title") or marker.get("tooltip") or "").strip()
        if not name:
            continue
        marker_url = popup.get("link") or (
            f"{page_url}?mapId={source_map_id}&markerId={marker['uid']}"
        )
        markers.append({
            "key": f"{map_definition['id']}:{marker['uid']}",
            "sourceKey": (source_map_id, str(marker["uid"])),
            "mapId": map_definition["id"],
            "markerId": str(marker["uid"]),
            "name": name,
            "labels": [labels.get(layer_id, "") for layer_id in marker.get("layers", [])],
            "x": float(marker["x"]),
            "y": float(marker["y"]),
            "description": plain_html(popup.get("description")),
            "descriptionHtml": popup.get("description") or "",
            "url": marker_url,
        })
    return map_info, markers


def clean_heading(heading):
    anchor = heading.find("a")
    value = anchor.get_text(" ", strip=True) if anchor else heading.get_text(" ", strip=True)
    previous = None
    while previous != value:
        previous = value
        value = re.sub(r"\s*\([^()]*\)\s*$", "", value).strip()
    return value


def grace_regions(page):
    soup = BeautifulSoup(page, "html.parser")
    start = next(
        (heading for heading in soup.find_all("h3") if "Site of Grace Locations" in heading.get_text()),
        None,
    )
    if not start:
        return {}
    result = {}
    region = ""
    area = ""
    for element in start.next_elements:
        name = getattr(element, "name", None)
        if name == "h3":
            text = element.get_text(" ", strip=True)
            if "Site of Grace Map Locations" in text:
                break
            if element is not start:
                region = clean_heading(element)
                area = region
        elif name == "h4" and region:
            area = clean_heading(element)
        elif name == "a" and element.get("href", "").startswith("/Interactive_Map"):
            item = element.find_parent("li")
            if not item or not region:
                continue
            query = element["href"].split("?", 1)[-1]
            map_match = re.search(r"mapId=(vm[0-9a-f]+)", query)
            marker_match = re.search(r"markerId=(\d+)", query)
            if not map_match or not marker_match:
                continue
            grace_name = re.sub(r"\s*Map Link\s*", " ", item.get_text(" ", strip=True), flags=re.I).strip()
            result[(map_match.group(1), marker_match.group(1))] = {
                "region": region,
                "area": area or region,
                "listedName": grace_name,
            }
    return result


def build_graces(maps, markers_by_map, region_info):
    graces = []
    for map_info in maps:
        for marker in markers_by_map[map_info["id"]]:
            if "Sites of Grace" not in marker["labels"]:
                continue
            info = region_info.get(marker["sourceKey"], {})
            region = info.get("region", "")
            area = info.get("area", "")
            if not region:
                soup = BeautifulSoup(marker["descriptionHtml"], "html.parser")
                links = [
                    anchor.get_text(" ", strip=True)
                    for anchor in soup.find_all("a", href=True)
                    if "Sites_of_Grace" not in anchor["href"]
                ]
                region = links[-1] if links else map_info["name"]
                area = region
            grace_name = info.get("listedName") or re.sub(
                r"\s*\(Site of Grace\)\s*$", "", marker["name"], flags=re.I,
            )
            graces.append({
                "id": marker["key"],
                "mapId": marker["mapId"],
                "markerId": marker["markerId"],
                "name": grace_name,
                "region": region,
                "area": area or region,
                "x": marker["x"],
                "y": marker["y"],
                "url": marker["url"],
            })
    return graces


def nearest_grace(marker, graces_by_map):
    candidates = graces_by_map.get(marker["mapId"], [])
    if not candidates:
        return None, math.inf
    grace = min(
        candidates,
        key=lambda candidate: (candidate["x"] - marker["x"]) ** 2 + (candidate["y"] - marker["y"]) ** 2,
    )
    distance = math.hypot(grace["x"] - marker["x"], grace["y"] - marker["y"])
    return grace, distance


def make_pickup(marker, graces_by_map, location_index=None, location_text=""):
    grace, distance = nearest_grace(marker, graces_by_map)
    grace_source = "nearest"
    if location_index:
        explicit = explicit_grace(marker, f"{marker['description']} {location_text}", location_index)
        if explicit:
            grace = explicit
            distance = math.hypot(grace["x"] - marker["x"], grace["y"] - marker["y"])
            grace_source = "wiki"
    return {
        "id": marker["key"],
        "mapId": marker["mapId"],
        "markerId": marker["markerId"],
        "x": round(marker["x"], 9),
        "y": round(marker["y"], 9),
        "graceId": grace["id"] if grace else None,
        "graceName": grace["name"] if grace else "Unknown grace",
        "graceSource": grace_source,
        "region": grace["region"] if grace else "Uncategorized",
        "area": grace["area"] if grace else "Uncategorized",
        "distance": round(distance, 9) if math.isfinite(distance) else None,
        "description": marker["description"],
        "url": marker["url"],
    }


def classify_marker(marker):
    name = marker["name"].lower()
    labels = set(marker["labels"])
    if name.startswith("lost ashes of war"):
        return "lost-ashes"
    if name.startswith("revered spirit ash"):
        return "revered-spirit-ashes"
    if "cookbook" in name:
        return "cookbooks"
    if "Flask Upgrades" in labels:
        if "golden seed" in name:
            return "golden-seeds"
        if "sacred tear" in name:
            return "sacred-tears"
        return "crystal-tears"
    if "Key Items" in labels:
        if "memory stone" in name:
            return "memory-stones"
        if "whetblade" in name:
            return "whetblades"
        if "gesture" in name:
            return "gestures"
        if "great rune" in name:
            return "great-runes"
        return "key-items"
    priority = [
        ("Shields", "shields"),
        ("Weapons", "weapons"),
        ("Armor", "armor"),
        ("Ashes of War", "ashes-of-war"),
        ("Spirit Ashes", "spirit-ashes"),
        ("Talismans", "talismans"),
        ("Scadutree Fragments", "scadutree-fragments"),
        ("Miquella's Cross", "miquella-cross"),
        ("Remembrances", "remembrances"),
        ("Spells", "spells"),
        ("Maps", "maps"),
        ("Consumables", "consumables"),
        ("Crafting Materials", "crafting-materials"),
        ("Upgrade Materials", "upgrade-materials"),
    ]
    for label, category in priority:
        if label in labels:
            return category
    return None


def normalize_name(value):
    text = html.unescape(value).lower().replace("&", " and ")
    text = re.sub(r"\s+-\s+.*$", "", text)
    text = re.sub(r"\s+\d+x\b.*$", "", text)
    text = re.sub(r"\s*\((?:spell|weapon)\)\s*$", "", text)
    text = text.replace("+", " ")
    return re.sub(r"[^a-z0-9]+", "", text)


def normalize_marker_name(value):
    text = re.sub(r"\s+-\s+.*$", "", html.unescape(value))
    text = re.sub(r"\s*\((?:altar|gesture|no [^)]+|[^)]*quest[^)]*)\)\s*$", "", text, flags=re.I)
    text = re.sub(r"\s+altar$", "", text, flags=re.I)
    text = re.sub(r"\s+gesture$", "", text, flags=re.I)
    return normalize_name(text)


def page_name(url):
    parsed = urlparse(url)
    path = unquote(parsed.path).rstrip("/")
    title = path.split("/")[-1].replace("_", " ")
    if parsed.fragment:
        title += f" {unquote(parsed.fragment).replace('_', ' ')}"
    return normalize_name(title)


def marker_matches_item(marker, item):
    if normalize_marker_name(marker["name"]) == normalize_name(item["name"]):
        return True
    marker_page = page_name(marker["url"])
    item_page = page_name(item["wikiUrl"])
    return bool(
        marker_page
        and marker_page != "interactivemap"
        and item_page
        and marker_page == item_page
    )


def dedupe_wiki_items(items):
    groups = defaultdict(list)
    for item_id, item in items.items():
        key = (normalize_name(item["name"]), tuple(sorted(item["categories"])))
        groups[key].append((item_id, item))
    result = dict(items)
    for group in groups.values():
        if len(group) < 2:
            continue
        ordered = sorted(
            group,
            key=lambda pair: (-len(pair[1]["pickups"]), -len(pair[1]["locationText"]), pair[0]),
        )
        canonical_id, canonical = ordered[0]
        for other_id, other in ordered[1:]:
            pickup_ids = {pickup["id"] for pickup in canonical["pickups"]}
            canonical["pickups"].extend(
                pickup for pickup in other["pickups"] if pickup["id"] not in pickup_ids
            )
            canonical["categories"].update(other["categories"])
            canonical["groups"].update(other["groups"])
            if len(other["locationText"]) > len(canonical["locationText"]):
                canonical["locationText"] = other["locationText"]
            result.pop(other_id, None)
        result[canonical_id] = canonical
    return result


def search_name(value):
    return re.sub(r"[^a-z0-9]+", " ", html.unescape(value).lower()).strip()


def infer_marker_groups(marker, category, known_groups):
    padded = f" {search_name(marker['name'])} {search_name(marker['description'])} "
    matches = []
    for group in known_groups:
        variants = {search_name(group)}
        if len(group) > 3 and group.endswith("s"):
            variants.add(search_name(group[:-1]))
        if group == "Torches":
            variants.add("torch")
        if any(len(variant) >= 3 and f" {variant} " in padded for variant in variants):
            matches.append(group)
    if not matches and category == "armor" and "set" in search_name(marker["name"]).split():
        if "Armor Sets" in known_groups:
            matches.append("Armor Sets")
    return matches


def build_location_index(graces):
    grace_names = defaultdict(list)
    areas = {}
    regions = {}
    for grace in graces:
        grace_names[search_name(grace["name"])].append(grace)
        areas[(grace["region"], grace["area"])] = {"region": grace["region"], "area": grace["area"]}
        regions[grace["region"]] = {"region": grace["region"], "area": grace["area"]}
    return grace_names, areas, regions


def mentioned(text, names):
    padded = f" {search_name(text)} "
    matches = [name for name in names if len(name) >= 4 and f" {name} " in padded]
    return max(matches, key=len) if matches else None


def explicit_grace(marker, text, location_index):
    grace_names, _, _ = location_index
    padded = f" {search_name(text)} "
    matches = []
    for name, candidates in grace_names.items():
        if len(name) >= 4 and f" {name} " in padded:
            matches.extend(grace for grace in candidates if grace["mapId"] == marker["mapId"])
    if not matches:
        return None
    return min(
        matches,
        key=lambda grace: (grace["x"] - marker["x"]) ** 2 + (grace["y"] - marker["y"]) ** 2,
    )


def infer_location(text, location_index):
    grace_names, areas, regions = location_index
    grace_name = mentioned(text, grace_names.keys())
    if grace_name:
        grace = grace_names[grace_name][0]
        return {
            "graceId": grace["id"],
            "graceName": grace["name"],
            "region": grace["region"],
            "area": grace["area"],
        }
    area_name = mentioned(text, [search_name(area) for _, area in areas])
    if area_name:
        match = next(value for value in areas.values() if search_name(value["area"]) == area_name)
        return {**match, "graceId": None, "graceName": "Wiki location"}
    region_name = mentioned(text, [search_name(region) for region in regions])
    if region_name:
        match = next(value for value in regions.values() if search_name(value["region"]) == region_name)
        return {**match, "graceId": None, "graceName": "Wiki location"}
    return {"graceId": None, "graceName": "Wiki location", "region": "Uncategorized", "area": "Uncategorized"}


def import_data():
    maps = []
    markers_by_map = {}
    all_markers = []
    for map_definition in MAP_PAGES:
        map_info, markers = fetch_map(map_definition)
        maps.append(map_info)
        markers_by_map[map_info["id"]] = markers
        all_markers.extend(markers)
    region_info = grace_regions(fetch_text(urljoin(BASE_URL, "Sites_of_Grace")))
    graces = build_graces(maps, markers_by_map, region_info)
    graces_by_map = defaultdict(list)
    for grace in graces:
        graces_by_map[grace["mapId"]].append(grace)
    graces_by_id = {grace["id"]: grace for grace in graces}
    location_index = build_location_index(graces)
    markers_by_source_key = {marker["sourceKey"]: marker for marker in all_markers}
    titles_by_category, groups_by_category = wiki_titles()
    wiki_items = fetch_wiki_items(titles_by_category, groups_by_category)
    for gesture in fetch_gesture_items():
        wiki_items[gesture["id"]] = gesture
    claimed = set()
    for item in wiki_items.values():
        item["pickups"] = []
        for source_key in item.pop("markerKeys"):
            marker = markers_by_source_key.get(source_key)
            if (
                not marker
                or marker["key"] in claimed
                or not classify_marker(marker)
                or not marker_matches_item(marker, item)
            ):
                continue
            item["pickups"].append(make_pickup(marker, graces_by_map, location_index, item["locationText"]))
            claimed.add(marker["key"])
    wiki_items = dedupe_wiki_items(wiki_items)
    name_index = defaultdict(list)
    category_name_index = defaultdict(list)
    url_index = defaultdict(list)
    for item_id, item in wiki_items.items():
        normalized = normalize_name(item["name"])
        name_index[normalized].append(item_id)
        source_page = page_name(item["wikiUrl"])
        if source_page and source_page != "interactivemap":
            url_index[source_page].append(item_id)
        for category in item["categories"]:
            category_name_index[(category, normalized)].append(item_id)
    for marker in all_markers:
        if marker["key"] in claimed:
            continue
        category = classify_marker(marker)
        if not category or category in PICKUP_CATEGORIES:
            continue
        source_page = page_name(marker["url"])
        candidates = [
            item_id for item_id in dict.fromkeys(url_index.get(source_page, []))
            if category in wiki_items[item_id]["categories"]
            or (category == "spells" and {"sorceries", "incantations"} & wiki_items[item_id]["categories"])
        ]
        if not candidates:
            normalized = normalize_marker_name(marker["name"])
            candidates = list(dict.fromkeys(category_name_index.get((category, normalized), [])))
        if not candidates and category == "spells":
            normalized = normalize_marker_name(marker["name"])
            candidates = [
                item_id for item_id in dict.fromkeys(name_index.get(normalized, []))
                if {"sorceries", "incantations"} & wiki_items[item_id]["categories"]
            ]
        if len(candidates) != 1:
            continue
        item = wiki_items[candidates[0]]
        item["pickups"].append(make_pickup(marker, graces_by_map, location_index, item["locationText"]))
        claimed.add(marker["key"])
    known_groups = sorted({group for item in wiki_items.values() for group in item["groups"]})
    items = []
    for item in wiki_items.values():
        pickups = sorted(item["pickups"], key=lambda pickup: (pickup["mapId"], int(pickup["markerId"])))
        if pickups:
            primary = pickups[0]
            location = {
                "graceId": primary["graceId"],
                "graceName": primary["graceName"],
                "region": primary["region"],
                "area": primary["area"],
            }
        else:
            location = infer_location(item["locationText"], location_index)
        description = item["locationText"] or (pickups[0]["description"] if pickups else "")
        items.append({
            "id": item["id"],
            "name": item["name"],
            "categories": sorted(item["categories"]),
            "groups": sorted(item["groups"]),
            "wikiUrl": item["wikiUrl"],
            "locationText": description,
            **location,
            "pickups": pickups,
            "granularity": "item",
        })
    for marker in all_markers:
        if marker["key"] in claimed:
            continue
        category = classify_marker(marker)
        if not category:
            continue
        pickup = make_pickup(marker, graces_by_map, location_index)
        items.append({
            "id": f"map:{marker['key']}",
            "name": marker["name"],
            "categories": [category],
            "groups": infer_marker_groups(marker, category, known_groups),
            "wikiUrl": marker["url"],
            "locationText": marker["description"],
            "graceId": pickup["graceId"],
            "graceName": pickup["graceName"],
            "region": pickup["region"],
            "area": pickup["area"],
            "pickups": [pickup],
            "granularity": "pickup" if category in PICKUP_CATEGORIES else "item",
        })
    items.sort(key=lambda item: (item["name"].lower(), item["id"]))
    used_categories = {category for item in items for category in item["categories"]}
    categories = [
        {"id": category, "name": CATEGORY_DETAILS[category][0], "group": CATEGORY_DETAILS[category][1]}
        for category in CATEGORY_DETAILS
        if category in used_categories
    ]
    for item in items:
        for pickup in item["pickups"]:
            if pickup["graceId"]:
                assert pickup["graceId"] in graces_by_id
    data = {
        "version": 1,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "source": {
            "name": "Fextralife Elden Ring Wiki",
            "url": BASE_URL,
            "mapUrl": urljoin(BASE_URL, "Interactive_Map"),
            "gracesUrl": urljoin(BASE_URL, "Sites_of_Grace"),
            "licenseUrl": "https://fextralife.com/wiki-license/",
        },
        "maps": maps,
        "categories": categories,
        "graces": sorted(graces, key=lambda grace: (grace["region"], grace["area"], grace["name"])),
        "items": items,
    }
    return data


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, default=OUTPUT)
    args = parser.parse_args()
    data = import_data()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n")
    category_counts = defaultdict(int)
    for item in data["items"]:
        for category in item["categories"]:
            category_counts[category] += 1
    mapped = sum(1 for item in data["items"] if item["pickups"])
    pickups = sum(len(item["pickups"]) for item in data["items"])
    print(f"Wrote {args.output}")
    print(f"Items: {len(data['items'])}; mapped: {mapped}; wiki-only: {len(data['items']) - mapped}; pickups: {pickups}; graces: {len(data['graces'])}")
    for category in sorted(category_counts):
        print(f"{category}: {category_counts[category]}")


if __name__ == "__main__":
    main()
