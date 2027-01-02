import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const data = JSON.parse(readFileSync(resolve(root, 'data/tracker.json'), 'utf8'));
const errors = [];

if (data.version !== 1) errors.push(`Unsupported data version: ${data.version}`);
for (const key of ['maps', 'categories', 'graces', 'items']) {
  if (!Array.isArray(data[key])) errors.push(`Missing array: ${key}`);
}

const mapIds = new Set(data.maps.map((map) => map.id));
const graceIds = new Set(data.graces.map((grace) => grace.id));
const categoryIds = new Set(data.categories.map((category) => category.id));
const itemIds = new Set();
const pickupIds = new Set();

if (mapIds.size !== 4) errors.push(`Expected four maps, found ${mapIds.size}`);
if (graceIds.size !== data.graces.length) errors.push('Duplicate grace IDs');
if (categoryIds.size !== data.categories.length) errors.push('Duplicate category IDs');

for (const item of data.items) {
  if (!item.id || itemIds.has(item.id)) errors.push(`Duplicate or missing item ID: ${item.id}`);
  itemIds.add(item.id);
  if (!item.name) errors.push(`Missing item name: ${item.id}`);
  if (!item.wikiUrl?.startsWith('https://')) errors.push(`Invalid item URL: ${item.id}`);
  if (!Array.isArray(item.categories) || item.categories.length === 0) {
    errors.push(`Missing categories: ${item.id}`);
  }
  for (const category of item.categories) {
    if (!categoryIds.has(category)) errors.push(`Unknown category ${category} on ${item.id}`);
  }
  if (!Array.isArray(item.groups)) errors.push(`Missing groups array: ${item.id}`);
  for (const group of item.groups || []) {
    if (typeof group !== 'string' || !group.trim()) errors.push(`Invalid group on ${item.id}`);
  }
  for (const pickup of item.pickups) {
    if (pickupIds.has(pickup.id)) errors.push(`Duplicate pickup ID: ${pickup.id}`);
    pickupIds.add(pickup.id);
    if (!mapIds.has(pickup.mapId)) errors.push(`Unknown map ${pickup.mapId} on ${pickup.id}`);
    if (pickup.graceId && !graceIds.has(pickup.graceId)) {
      errors.push(`Unknown grace ${pickup.graceId} on ${pickup.id}`);
    }
    if (!Number.isFinite(pickup.x) || !Number.isFinite(pickup.y)) {
      errors.push(`Invalid coordinates on ${pickup.id}`);
    }
  }
}

for (const category of ['weapons', 'shields', 'armor', 'ashes-of-war', 'sorceries', 'incantations', 'spirit-ashes', 'talismans', 'cookbooks']) {
  if (!categoryIds.has(category)) errors.push(`Missing core category: ${category}`);
}
if (data.items.length < 1000) errors.push(`Dataset unexpectedly small: ${data.items.length}`);
if (pickupIds.size < 1000) errors.push(`Too few mapped pickups: ${pickupIds.size}`);
const weaponGroups = new Set(data.items.filter((item) => item.categories.includes('weapons')).flatMap((item) => item.groups));
if (weaponGroups.size < 30) errors.push(`Too few weapon groups: ${weaponGroups.size}`);

if (errors.length) {
  console.error(errors.slice(0, 50).join('\n'));
  process.exit(1);
}

const groupCount = new Set(data.items.flatMap((item) => item.groups)).size;
console.log(`Validated ${data.items.length} items, ${pickupIds.size} pickups, ${data.graces.length} graces, ${data.categories.length} categories, and ${groupCount} groups.`);
