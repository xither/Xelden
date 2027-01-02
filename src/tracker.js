export function progressFor(items, collected, categoryId = 'all') {
  const filtered = categoryId === 'all'
    ? items
    : items.filter((item) => item.categories.includes(categoryId));
  const total = filtered.length;
  const complete = filtered.filter((item) => collected.has(item.id)).length;
  return {
    total,
    collected: complete,
    remaining: total - complete,
    percent: total ? Math.round((complete / total) * 100) : 0,
  };
}

function primaryGroup(item) {
  return (item.groups || [])[0] || '';
}

export function compareItems(a, b, sort = 'name') {
  if (sort === 'group') {
    const aGroup = primaryGroup(a);
    const bGroup = primaryGroup(b);
    if (!aGroup && bGroup) return 1;
    if (aGroup && !bGroup) return -1;
    if (aGroup !== bGroup) return aGroup.localeCompare(bGroup);
  }
  return a.name.localeCompare(b.name) || (a.id || '').localeCompare(b.id || '');
}

export function sortItems(items, sort = 'name') {
  return [...items].sort((a, b) => compareItems(a, b, sort));
}

export function groupItems(items) {
  const groups = new Map();
  for (const item of sortItems(items, 'group')) {
    const name = primaryGroup(item) || 'Ungrouped';
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(item);
  }
  return groups;
}

function normalizedQuery(value) {
  return value.trim().toLowerCase();
}

function itemMatchesLocation(item, filters, gracesById) {
  const inferredGrace = item.graceId ? gracesById.get(item.graceId) : null;
  const locations = [
    {
      mapId: inferredGrace?.mapId,
      region: item.region,
      area: item.area,
      graceId: item.graceId,
    },
    ...item.pickups,
  ];
  return locations.some((location) => {
    if (filters.map !== 'all' && location.mapId !== filters.map) return false;
    if (filters.region !== 'all' && location.region !== filters.region) return false;
    if (filters.area !== 'all' && location.area !== filters.area) return false;
    if (filters.grace !== 'all' && location.graceId !== filters.grace) return false;
    return true;
  });
}

export function filterItems(items, gracesById, filters, collected) {
  const query = normalizedQuery(filters.query);
  return items.filter((item) => {
    if (filters.category !== 'all' && !item.categories.includes(filters.category)) return false;
    if (filters.group && filters.group !== 'all' && !(item.groups || []).includes(filters.group)) return false;
    if (filters.status === 'collected' && !collected.has(item.id)) return false;
    if (filters.status === 'remaining' && collected.has(item.id)) return false;
    if (!itemMatchesLocation(item, filters, gracesById)) return false;
    if (query) {
      const haystack = normalizedQuery([
        item.name,
        item.locationText,
        item.region,
        item.area,
        item.graceName,
        (item.groups || []).join(' '),
      ].join(' '));
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
}

function placementMatches(placement, filters) {
  if (filters.map !== 'all' && placement.mapId !== filters.map) return false;
  if (filters.region !== 'all' && placement.region !== filters.region) return false;
  if (filters.area !== 'all' && placement.area !== filters.area) return false;
  if (filters.grace !== 'all' && placement.graceId !== filters.grace) return false;
  return true;
}

export function buildRunGroups(items, gracesById, filters, collected) {
  const matchingItems = filterItems(items, gracesById, filters, collected);
  const groups = new Map();
  for (const item of matchingItems) {
    const isCollected = collected.has(item.id);
    if (filters.status === 'remaining' && isCollected) continue;
    if (filters.status === 'collected' && !isCollected) continue;
    const placements = item.pickups.length ? item.pickups : [{
      id: `${item.id}:wiki`,
      mapId: item.graceId ? gracesById.get(item.graceId)?.mapId : '',
      graceId: item.graceId,
      graceName: item.graceName || 'Wiki location',
      region: item.region,
      area: item.area,
      x: null,
      y: null,
      description: item.locationText,
      url: item.wikiUrl,
    }];
    for (const pickup of placements) {
      if (!placementMatches(pickup, filters)) continue;
      const key = [pickup.mapId, pickup.region, pickup.area, pickup.graceId || pickup.graceName].join('|');
      if (!groups.has(key)) {
        groups.set(key, {
          key,
          mapId: pickup.mapId,
          region: pickup.region,
          area: pickup.area,
          graceId: pickup.graceId,
          graceName: pickup.graceName || 'Wiki location',
          entries: new Map(),
        });
      }
      const group = groups.get(key);
      if (!group.entries.has(item.id)) {
        group.entries.set(item.id, { item, pickup, collected: isCollected });
      }
    }
  }
  return [...groups.values()].map((group) => {
    const entries = [...group.entries.values()].sort((a, b) => compareItems(a.item, b.item, filters.sort));
    const complete = entries.filter((entry) => entry.collected).length;
    return {
      ...group,
      entries,
      total: entries.length,
      collected: complete,
      remaining: entries.length - complete,
    };
  }).sort((a, b) => {
    const left = [a.region, a.area, a.graceName].join('|');
    const right = [b.region, b.area, b.graceName].join('|');
    return left.localeCompare(right);
  });
}

function distanceSquared(a, b) {
  return (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
}

export function suggestRoute(group, gracesById) {
  const grace = group.graceId ? gracesById.get(group.graceId) : null;
  const remaining = group.entries.filter((entry) => (
    Number.isFinite(entry.pickup.x) && Number.isFinite(entry.pickup.y)
  ));
  const withoutCoordinates = group.entries.filter((entry) => !remaining.includes(entry));
  if (!remaining.length) return withoutCoordinates;
  let current = grace && Number.isFinite(grace.x) && Number.isFinite(grace.y)
    ? grace
    : remaining[0].pickup;
  const ordered = [];
  while (remaining.length) {
    let bestIndex = 0;
    let bestDistance = Infinity;
    for (let index = 0; index < remaining.length; index += 1) {
      const distance = distanceSquared(current, remaining[index].pickup);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestIndex = index;
      }
    }
    const [next] = remaining.splice(bestIndex, 1);
    ordered.push(next);
    current = next.pickup;
  }
  return [...ordered, ...withoutCoordinates];
}

export function validateProgress(value, validItemIds) {
  if (!value || value.version !== 1 || !Array.isArray(value.collected)) {
    throw new Error('This is not a Xelden progress file.');
  }
  const unknown = value.collected.filter((id) => typeof id !== 'string' || !validItemIds.has(id));
  if (unknown.length) {
    throw new Error(`Progress file contains ${unknown.length} unknown item IDs.`);
  }
  return new Set(value.collected);
}
