import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRunGroups,
  filterItems,
  groupItems,
  progressFor,
  sortItems,
  suggestRoute,
  validateProgress,
} from '../src/tracker.js';

const graces = [
  { id: 'g1', mapId: 'overland', name: 'Gatefront', region: 'Limgrave', area: 'Main Limgrave', x: 0, y: 0 },
  { id: 'g2', mapId: 'overland', name: 'Agheel Lake North', region: 'Limgrave', area: 'Main Limgrave', x: 1, y: 1 },
];
const gracesById = new Map(graces.map((grace) => [grace.id, grace]));

function pickup(id, graceId, x, y) {
  const grace = gracesById.get(graceId);
  return {
    id,
    mapId: 'overland',
    graceId,
    graceName: grace.name,
    region: grace.region,
    area: grace.area,
    x,
    y,
    description: `${id} directions`,
    url: `https://example.com/${id}`,
  };
}

const items = [
  {
    id: 'a', name: 'Dagger', categories: ['weapons'], groups: ['Daggers'], locationText: 'Murkwater Cave',
    region: 'Limgrave', area: 'Main Limgrave', graceId: 'g1', graceName: 'Gatefront',
    pickups: [pickup('p1', 'g1', 0.1, 0.1)],
  },
  {
    id: 'b', name: 'Moonveil', categories: ['weapons'], groups: ['Katanas'], locationText: 'Gael Tunnel',
    region: 'Caelid', area: 'Caelid', graceId: 'g2', graceName: 'Agheel Lake North',
    pickups: [pickup('p2', 'g2', 0.9, 0.9)],
  },
  {
    id: 'c', name: 'Golden Seed', categories: ['golden-seeds'], groups: [], locationText: 'On a corpse',
    region: 'Limgrave', area: 'Main Limgrave', graceId: 'g1', graceName: 'Gatefront',
    pickups: [pickup('p3', 'g1', 0.2, 0.1)],
  },
  {
    id: 'd', name: 'Wiki Cookbook', categories: ['cookbooks'], groups: ["Armorer's Cookbook"], locationText: 'Near Gatefront',
    region: 'Limgrave', area: 'Main Limgrave', graceId: 'g1', graceName: 'Gatefront', pickups: [],
  },
  {
    id: 'e', name: 'Two Locations', categories: ['talismans'], groups: ['Talismans'], locationText: 'Two possible pickups',
    region: 'Limgrave', area: 'Main Limgrave', graceId: 'g1', graceName: 'Gatefront',
    pickups: [pickup('p4', 'g1', 0.3, 0.1), pickup('p5', 'g2', 0.8, 0.8)],
  },
];

const filters = (overrides = {}) => ({
  query: '', category: 'all', group: 'all', map: 'all', region: 'all', area: 'all', grace: 'all', status: 'all', sort: 'name',
  ...overrides,
});

test('progress counts unique items overall and within categories', () => {
  const collected = new Set(['a']);
  assert.deepEqual(progressFor(items, collected), { total: 5, collected: 1, remaining: 4, percent: 20 });
  assert.deepEqual(progressFor(items, collected, 'weapons'), { total: 2, collected: 1, remaining: 1, percent: 50 });
});

test('filters combine search, category, status, and any matching pickup location', () => {
  const collected = new Set(['a']);
  assert.deepEqual(
    filterItems(items, gracesById, filters({ category: 'weapons', status: 'remaining' }), collected).map((item) => item.id),
    ['b'],
  );
  assert.deepEqual(
    filterItems(items, gracesById, filters({ query: 'two possible' }), collected).map((item) => item.id),
    ['e'],
  );
  assert.deepEqual(
    filterItems(items, gracesById, filters({ grace: 'g2' }), collected).map((item) => item.id),
    ['b', 'e'],
  );
});

test('filters and searches by source subgroup', () => {
  assert.deepEqual(
    filterItems(items, gracesById, filters({ group: 'Daggers' }), new Set()).map((item) => item.id),
    ['a'],
  );
  assert.deepEqual(
    filterItems(items, gracesById, filters({ query: 'Katanas' }), new Set()).map((item) => item.id),
    ['b'],
  );
});

test('sorts and groups by subgroup with ungrouped items last', () => {
  const sorted = sortItems(items, 'group');
  assert.equal(sorted.at(-1).id, 'c');
  const grouped = groupItems(items);
  assert.deepEqual([...grouped.keys()], ["Armorer's Cookbook", 'Daggers', 'Katanas', 'Talismans', 'Ungrouped']);
  assert.deepEqual(grouped.get('Daggers').map((item) => item.id), ['a']);
  assert.deepEqual(grouped.get('Ungrouped').map((item) => item.id), ['c']);
});

test('run groups hide collected items everywhere and retain wiki-only acquisitions', () => {
  const collected = new Set(['a', 'e']);
  const groups = buildRunGroups(items, gracesById, filters({ grace: 'g1', status: 'remaining' }), collected);
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].entries.map((entry) => entry.item.id), ['c', 'd']);
  assert.equal(groups[0].remaining, 2);
});

test('an item with two pickups appears in both grace groups until collected', () => {
  const groups = buildRunGroups(items, gracesById, filters({ category: 'talismans' }), new Set());
  assert.equal(groups.length, 2);
  assert.ok(groups.every((group) => group.entries[0].item.id === 'e'));
  const remaining = buildRunGroups(items, gracesById, filters({ category: 'talismans', status: 'remaining' }), new Set(['e']));
  assert.equal(remaining.length, 0);
});

test('suggested route uses nearest-neighbor order without mutating the group', () => {
  const group = {
    graceId: 'g1',
    entries: [
      { item: items[1], pickup: pickup('far', 'g2', 0.9, 0.9) },
      { item: items[0], pickup: pickup('near', 'g1', 0.1, 0.1) },
      { item: items[2], pickup: pickup('middle', 'g1', 0.2, 0.1) },
      { item: items[3], pickup: { x: null, y: null } },
    ],
  };
  const originalOrder = group.entries.map((entry) => entry.pickup.id);
  const route = suggestRoute(group, gracesById);
  assert.deepEqual(route.map((entry) => entry.pickup.id), ['near', 'middle', 'far', undefined]);
  assert.deepEqual(group.entries.map((entry) => entry.pickup.id), originalOrder);
});

test('progress import validates version and item IDs', () => {
  const validIds = new Set(items.map((item) => item.id));
  assert.deepEqual([...validateProgress({ version: 1, collected: ['a', 'b'] }, validIds)], ['a', 'b']);
  assert.throws(() => validateProgress({ version: 2, collected: [] }, validIds), /not a Xelden progress file/);
  assert.throws(() => validateProgress({ version: 1, collected: ['unknown'] }, validIds), /unknown item IDs/);
});
