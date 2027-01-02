import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildRunGroups, suggestRoute } from '../src/tracker.js';

const data = JSON.parse(readFileSync(new URL('../data/tracker.json', import.meta.url), 'utf8'));
const itemsByName = new Map(data.items.map((item) => [item.name, item]));

function categoryItems(category) {
  return data.items.filter((item) => item.categories.includes(category));
}

test('dataset covers all maps and the core collectible categories', () => {
  assert.equal(data.maps.length, 4);
  assert.ok(data.graces.length >= 400);
  assert.ok(data.items.length >= 4500);
  assert.ok(categoryItems('weapons').length >= 400);
  assert.ok(categoryItems('shields').length >= 70);
  assert.ok(categoryItems('cookbooks').length >= 100);
  assert.ok(categoryItems('gestures').length >= 50);
  assert.ok(categoryItems('sorceries').length >= 80);
  assert.ok(categoryItems('incantations').length >= 120);
  assert.ok(categoryItems('talismans').length >= 150);
});

test('core categories do not contain duplicate item names', () => {
  for (const category of ['weapons', 'shields', 'armor', 'ashes-of-war', 'cookbooks', 'sorceries', 'incantations', 'spirit-ashes', 'talismans', 'gestures']) {
    const names = categoryItems(category).map((item) => item.name.toLowerCase());
    assert.equal(new Set(names).size, names.length, `Duplicate names in ${category}`);
  }
});

test('wiki and map joins preserve known items and reject a bad cross-link', () => {
  const cookbook = itemsByName.get("Armorer's Cookbook (1)");
  assert.ok(cookbook.pickups.some((pickup) => pickup.graceName === 'Agheel Lake North'));
  const armor = itemsByName.get('Kaiden Set');
  assert.ok(armor.pickups.every((pickup) => pickup.id !== 'overland:1210'));
  const sword = itemsByName.get('Stone-Sheathed Sword');
  assert.ok(sword.pickups.length >= 3);
  assert.ok(data.items.every((item) => !item.id.startsWith('map:') || !item.name.startsWith('Stone-Sheathed Sword')));
});

test('explicit wiki grace directions take precedence over conflicting coordinates', () => {
  const gesture = itemsByName.get('Calm Down!');
  assert.equal(gesture.graceName, 'Murkwater Cave');
  assert.equal(gesture.pickups[0].graceSource, 'wiki');
  const ash = itemsByName.get('Ash of War: Barricade Shield');
  assert.equal(ash.graceName, 'Castle Morne Rampart');
});

test('stackable upgrades remain separate pickup entries', () => {
  for (const category of ['golden-seeds', 'sacred-tears', 'crystal-tears', 'scadutree-fragments']) {
    const pickups = categoryItems(category);
    assert.ok(pickups.length > 0);
    assert.ok(pickups.every((item) => item.granularity === 'pickup' && item.pickups.length === 1));
  }
});

test('all pickups identify their grace assignment method', () => {
  for (const item of data.items) {
    for (const pickup of item.pickups) {
      assert.ok(['wiki', 'nearest'].includes(pickup.graceSource), `${item.name} ${pickup.id}`);
    }
  }
});

test('source subgroups cover weapon classes and related collectible groups', () => {
  const expected = new Map([
    ['Dagger', 'Daggers'],
    ['Longsword', 'Straight Swords'],
    ['Moonveil', 'Katanas'],
    ['Giant-Crusher', 'Colossal Weapons'],
    ["Armorer's Cookbook (1)", "Armorer's Cookbook"],
    ['Mushroom Set', 'Armor Sets'],
    ['Comet', 'Glintstone Sorceries'],
    ['Golden Vow (Spell)', 'Erdtree Incantations'],
  ]);
  for (const [name, group] of expected) {
    assert.deepEqual(itemsByName.get(name)?.groups, [group], name);
  }
  for (const category of ['weapons', 'shields', 'armor', 'sorceries', 'cookbooks']) {
    assert.ok(categoryItems(category).every((item) => item.groups.length > 0), category);
  }
  const weaponGroups = new Set(categoryItems('weapons').flatMap((item) => item.groups));
  assert.ok(weaponGroups.size >= 30);
  assert.ok(weaponGroups.has('Axes') && weaponGroups.has('Colossal Swords') && weaponGroups.has('Daggers'));
});

test('real data produces run groups and route suggestions without errors', () => {
  const gracesById = new Map(data.graces.map((grace) => [grace.id, grace]));
  const filters = {
    query: '', category: 'all', group: 'all', map: 'all', region: 'all', area: 'all', grace: 'all', status: 'remaining', sort: 'group',
  };
  const groups = buildRunGroups(data.items, gracesById, filters, new Set());
  assert.ok(groups.length >= 300);
  for (const group of groups.slice(0, 50)) {
    assert.equal(suggestRoute(group, gracesById).length, group.entries.length);
  }
  const gesture = itemsByName.get('Calm Down!');
  const graceId = gesture.pickups[0].graceId;
  const murkwater = buildRunGroups(data.items, gracesById, { ...filters, grace: graceId }, new Set());
  assert.equal(murkwater.length, 1);
  assert.ok(murkwater[0].entries.some((entry) => entry.item.id === gesture.id));
});
