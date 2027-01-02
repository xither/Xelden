import {
  buildRunGroups,
  filterItems,
  groupItems,
  progressFor,
  sortItems,
  suggestRoute,
  validateProgress,
} from './tracker.js';

const STORAGE_KEY = 'xelden.progress.v1';
const PAGE_SIZE = 100;
const GROUP_PAGE_SIZE = 20;

const defaultFilters = () => ({
  query: '',
  category: 'all',
  group: 'all',
  map: 'all',
  region: 'all',
  area: 'all',
  grace: 'all',
  status: 'remaining',
  sort: 'name',
});

const state = {
  data: null,
  gracesById: new Map(),
  categoriesById: new Map(),
  mapsById: new Map(),
  collected: new Set(),
  filters: defaultFilters(),
  view: 'collection',
  itemLimit: PAGE_SIZE,
  groupLimit: GROUP_PAGE_SIZE,
  routeOptimized: false,
};

const byId = (id) => document.getElementById(id);

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#039;',
  })[character]);
}

function safeUrl(value) {
  try {
    const url = new URL(value, window.location.href);
    return url.protocol === 'https:' ? url.href : '#';
  } catch {
    return '#';
  }
}

function setStatus(message, isError = false) {
  const element = byId('status-message');
  element.textContent = message;
  element.classList.toggle('is-error', isError);
}

function pathFor(region, area, grace) {
  return [region, area, grace].filter(Boolean).filter((value, index, values) => (
    value && value !== 'Uncategorized' && values[index - 1] !== value
  )).join(' › ') || 'Uncategorized';
}

function categoryNames(item) {
  return item.categories.map((category) => state.categoriesById.get(category)?.name || category);
}

function badgeList(item) {
  const badges = [
    ...categoryNames(item).map((name) => ({ name, group: false })),
    ...(item.groups || []).map((name) => ({ name, group: true })),
  ];
  return `<div class="badge-list">${badges.map(({ name, group }) => (
    `<span class="badge${group ? ' badge--group' : ''}">${escapeHtml(name)}</span>`
  )).join('')}</div>`;
}

function loadProgress() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const validIds = new Set(state.data.items.map((item) => item.id));
    state.collected = validateProgress(JSON.parse(raw), validIds);
  } catch (error) {
    setStatus(`Saved progress could not be loaded: ${error.message}`, true);
  }
}

function saveProgress() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      version: 1,
      collected: [...state.collected],
    }));
  } catch (error) {
    setStatus(`Progress could not be saved: ${error.message}`, true);
  }
}

function renderSourceMeta() {
  const generated = new Date(state.data.generatedAt);
  const date = Number.isNaN(generated.getTime())
    ? state.data.generatedAt
    : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(generated);
  const pickups = state.data.items.reduce((total, item) => total + item.pickups.length, 0);
  byId('source-meta').textContent = `${state.data.items.length.toLocaleString()} entries · ${pickups.toLocaleString()} mapped pickups · ${state.data.graces.length} graces · data refreshed ${date}`;
  byId('source-link').href = safeUrl(state.data.source.url);
}

function progressBar(percent) {
  return `<div class="progress-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}"><div class="progress-track__bar" style="width:${percent}%"></div></div>`;
}

function renderProgress() {
  const overall = progressFor(state.data.items, state.collected);
  byId('overall-progress').innerHTML = `
    <div>
      <div class="overall-progress__number">${overall.percent}%</div>
      <div class="overall-progress__label">complete</div>
    </div>
    ${progressBar(overall.percent)}
    <div class="overall-progress__label">${overall.collected.toLocaleString()} / ${overall.total.toLocaleString()} collected<br>${overall.remaining.toLocaleString()} remaining</div>
  `;
  byId('category-progress').innerHTML = state.data.categories.map((category) => {
    const progress = progressFor(state.data.items, state.collected, category.id);
    if (!progress.total) return '';
    const active = state.filters.category === category.id ? ' is-active' : '';
    return `
      <button class="category-card${active}" type="button" data-category="${escapeHtml(category.id)}" aria-pressed="${Boolean(active)}">
        <span class="category-card__top">
          <strong>${escapeHtml(category.name)}</strong>
          <span class="category-card__count">${progress.collected}/${progress.total}</span>
        </span>
        ${progressBar(progress.percent)}
        <span class="category-card__group">${escapeHtml(category.group)} · ${progress.percent}%</span>
      </button>
    `;
  }).join('');
}

function locationRecords() {
  const records = state.data.graces.map((grace) => ({
    mapId: grace.mapId,
    region: grace.region,
    area: grace.area,
    graceId: grace.id,
    graceName: grace.name,
  }));
  for (const item of state.data.items) {
    records.push({
      mapId: item.graceId ? state.gracesById.get(item.graceId)?.mapId : '',
      region: item.region,
      area: item.area,
      graceId: item.graceId,
      graceName: item.graceName,
    });
    records.push(...item.pickups);
  }
  return records;
}

function setSelectOptions(id, options, current, allLabel) {
  const select = byId(id);
  const nextOptions = [{ value: 'all', label: allLabel }, ...options];
  select.replaceChildren();
  for (const option of nextOptions) {
    const element = document.createElement('option');
    element.value = option.value;
    element.textContent = option.label;
    select.append(element);
  }
  const value = nextOptions.some((option) => option.value === current) ? current : 'all';
  select.value = value;
  return value;
}

function uniqueOptions(values) {
  return [...new Set(values.filter(Boolean))].sort((a, b) => a.localeCompare(b)).map((value) => ({
    value,
    label: value,
  }));
}

function updateFilterOptions() {
  const records = locationRecords();
  const filters = state.filters;
  state.filters.category = setSelectOptions('filter-category', state.data.categories.map((category) => ({
    value: category.id,
    label: category.name,
  })), filters.category, 'All categories');
  const categoryItems = filters.category === 'all'
    ? state.data.items
    : state.data.items.filter((item) => item.categories.includes(filters.category));
  state.filters.group = setSelectOptions(
    'filter-group',
    uniqueOptions(categoryItems.flatMap((item) => item.groups || [])),
    filters.group,
    'All groups',
  );
  state.filters.map = setSelectOptions('filter-map', state.data.maps.map((map) => ({
    value: map.id,
    label: map.name,
  })), filters.map, 'All maps');
  const regionRecords = records.filter((record) => filters.map === 'all' || record.mapId === filters.map);
  state.filters.region = setSelectOptions(
    'filter-region',
    uniqueOptions(regionRecords.map((record) => record.region)),
    filters.region,
    'All regions',
  );
  const areaRecords = regionRecords.filter((record) => filters.region === 'all' || record.region === filters.region);
  state.filters.area = setSelectOptions(
    'filter-area',
    uniqueOptions(areaRecords.map((record) => record.area)),
    filters.area,
    'All areas',
  );
  const graceRecords = areaRecords.filter((record) => filters.area === 'all' || record.area === filters.area);
  const graceOptions = [...new Map(
    graceRecords.filter((record) => record.graceId).map((record) => [record.graceId, {
      value: record.graceId,
      label: record.graceName,
    }]),
  ).values()].sort((a, b) => a.label.localeCompare(b.label));
  state.filters.grace = setSelectOptions('filter-grace', graceOptions, filters.grace, 'All graces');
}

function syncFilterControls() {
  byId('filter-query').value = state.filters.query;
  byId('filter-category').value = state.filters.category;
  byId('filter-group').value = state.filters.group;
  byId('filter-map').value = state.filters.map;
  byId('filter-region').value = state.filters.region;
  byId('filter-area').value = state.filters.area;
  byId('filter-grace').value = state.filters.grace;
  byId('filter-status').value = state.filters.status;
  byId('filter-sort').value = state.filters.sort;
}

function itemRow(item) {
  const collected = state.collected.has(item.id);
  const pickupNote = item.pickups.length > 1
    ? `${item.pickups.length} mapped locations`
    : item.pickups.length === 1 ? '1 mapped location' : 'Wiki-only acquisition';
  const alternateLocations = item.pickups.slice(1).map((pickup) => (
    pathFor(pickup.region, pickup.area, pickup.graceName)
  )).join('; ');
  return `
    <tr class="${collected ? 'is-collected' : ''}">
      <td class="check-cell"><input class="item-checkbox" type="checkbox" data-item-id="${escapeHtml(item.id)}" aria-label="Mark ${escapeHtml(item.name)} collected" ${collected ? 'checked' : ''}></td>
      <td>
        <a class="item-name" href="${escapeHtml(safeUrl(item.wikiUrl))}" target="_blank" rel="noopener">${escapeHtml(item.name)}</a>
        ${badgeList(item)}
        <div class="item-subline">${escapeHtml(pickupNote)}</div>
      </td>
      <td class="location-cell">
        <div>${escapeHtml(pathFor(item.region, item.area, item.graceName))}</div>
        <div class="location-path">${escapeHtml(item.pickups[0] ? state.mapsById.get(item.pickups[0].mapId)?.name || '' : 'No exact map pin')}</div>
      </td>
      <td class="description-cell">
        <details>
          <summary>Directions</summary>
          <p>${escapeHtml(item.locationText || 'Open the source page for acquisition details.')}</p>
          ${alternateLocations ? `<p>Other mapped locations: ${escapeHtml(alternateLocations)}</p>` : ''}
        </details>
      </td>
    </tr>
  `;
}

function collectionTable(items) {
  return `
    <div class="table-wrapper">
      <table>
        <thead><tr><th class="check-cell">Got</th><th>Item</th><th>Region / area / grace</th><th>Acquisition</th></tr></thead>
        <tbody>${items.map(itemRow).join('')}</tbody>
      </table>
    </div>
  `;
}

function renderCollection() {
  const filtered = sortItems(
    filterItems(state.data.items, state.gracesById, state.filters, state.collected),
    state.filters.sort,
  );
  const visible = filtered.slice(0, state.itemLimit);
  byId('collection-count').textContent = `${filtered.length.toLocaleString()} matching items`;
  if (!visible.length) {
    byId('collection-results').innerHTML = '<div class="empty-state">No items match these filters. Try clearing filters or changing the status.</div>';
  } else if (state.filters.sort === 'group') {
    const totals = groupItems(filtered);
    const groups = groupItems(visible);
    byId('collection-results').innerHTML = [...groups.entries()].map(([name, items]) => `
      <section class="collection-group">
        <h3 class="collection-group__title">
          ${escapeHtml(name)}
          <span class="collection-group__count">${totals.get(name)?.length || items.length} items</span>
        </h3>
        ${collectionTable(items)}
      </section>
    `).join('');
  } else {
    byId('collection-results').innerHTML = collectionTable(visible);
  }
  const showMore = byId('show-more-items');
  showMore.hidden = filtered.length <= state.itemLimit;
  showMore.textContent = `Show more (${Math.max(0, filtered.length - state.itemLimit)} remaining)`;
}

function runEntry(entry, index) {
  const { item, pickup, collected } = entry;
  const mapName = state.mapsById.get(pickup.mapId)?.name || 'Wiki entry';
  const graceSource = pickup.graceSource === 'wiki' ? ' · grace from directions' : pickup.graceSource === 'nearest' ? ' · nearest grace' : '';
  const description = pickup.description || item.locationText;
  return `
    <div class="run-entry ${collected ? 'is-collected' : ''}">
      <input class="item-checkbox" type="checkbox" data-item-id="${escapeHtml(item.id)}" aria-label="Mark ${escapeHtml(item.name)} collected" ${collected ? 'checked' : ''}>
      <span class="route-number">${state.routeOptimized ? index + 1 : '·'}</span>
      <div>
        <a class="item-name" href="${escapeHtml(safeUrl(pickup.url || item.wikiUrl))}" target="_blank" rel="noopener">${escapeHtml(item.name)}</a>
        ${badgeList(item)}
        <div class="pickup-meta">${escapeHtml(mapName)}${escapeHtml(graceSource)}${item.pickups.length > 1 ? ` · ${item.pickups.length} possible locations` : ''}</div>
      </div>
      <div class="run-entry__description">
        <details>
          <summary>Directions</summary>
          <p>${escapeHtml(description || 'Open the source page for acquisition details.')}</p>
        </details>
      </div>
    </div>
  `;
}

function runGroup(group) {
  const entries = state.routeOptimized ? suggestRoute(group, state.gracesById) : group.entries;
  return `
    <section class="run-group">
      <header class="run-group__header">
        <div>
          <h3 class="run-group__title">${escapeHtml(group.graceName)}</h3>
          <div class="location-path">${escapeHtml(pathFor(group.region, group.area, ''))} · ${escapeHtml(state.mapsById.get(group.mapId)?.name || 'Wiki entry')}</div>
        </div>
        <span class="run-group__progress">${group.remaining} remaining · ${group.collected}/${group.total} collected</span>
      </header>
      <div>${entries.map(runEntry).join('')}</div>
    </section>
  `;
}

function renderRun() {
  const groups = buildRunGroups(state.data.items, state.gracesById, state.filters, state.collected);
  const visible = groups.slice(0, state.groupLimit);
  if (!visible.length) {
    byId('run-results').innerHTML = '<div class="empty-state">No pickups match this run. Narrow the location filters or clear them to browse every grace.</div>';
  } else {
    byId('run-results').innerHTML = `<div class="run-groups">${visible.map(runGroup).join('')}</div>`;
  }
  const showMore = byId('show-more-groups');
  showMore.hidden = groups.length <= state.groupLimit;
  showMore.textContent = `Show more groups (${Math.max(0, groups.length - state.groupLimit)} remaining)`;
}

function renderResults() {
  if (state.view === 'collection') {
    renderCollection();
  } else {
    renderRun();
  }
}

function renderView() {
  const collection = state.view === 'collection';
  byId('collection-view').hidden = !collection;
  byId('run-view').hidden = collection;
  byId('collection-tab').classList.toggle('is-active', collection);
  byId('run-tab').classList.toggle('is-active', !collection);
  byId('collection-tab').setAttribute('aria-selected', String(collection));
  byId('run-tab').setAttribute('aria-selected', String(!collection));
  renderResults();
}

function renderAll() {
  renderProgress();
  updateFilterOptions();
  syncFilterControls();
  renderView();
}

function resetPagination() {
  state.itemLimit = PAGE_SIZE;
  state.groupLimit = GROUP_PAGE_SIZE;
}

function bindEvents() {
  byId('filter-query').addEventListener('input', (event) => {
    state.filters.query = event.target.value;
    resetPagination();
    renderResults();
  });
  const filterIds = ['category', 'group', 'map', 'region', 'area', 'grace', 'status', 'sort'];
  for (const name of filterIds) {
    byId(`filter-${name}`).addEventListener('change', (event) => {
      state.filters[name] = event.target.value;
      resetPagination();
      if (['category', 'map', 'region', 'area'].includes(name)) {
        updateFilterOptions();
        syncFilterControls();
      }
      renderProgress();
      renderResults();
    });
  }
  byId('clear-filters').addEventListener('click', () => {
    state.filters = defaultFilters();
    resetPagination();
    setStatus('');
    renderAll();
  });
  byId('collection-tab').addEventListener('click', () => {
    state.view = 'collection';
    renderView();
  });
  byId('run-tab').addEventListener('click', () => {
    state.view = 'run';
    resetPagination();
    renderView();
  });
  byId('category-progress').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-category]');
    if (!button) return;
    state.filters.category = state.filters.category === button.dataset.category ? 'all' : button.dataset.category;
    resetPagination();
    updateFilterOptions();
    syncFilterControls();
    renderProgress();
    renderResults();
  });
  const handleCheckbox = (event) => {
    const checkbox = event.target.closest('input[data-item-id]');
    if (!checkbox) return;
    const itemId = checkbox.dataset.itemId;
    const item = state.data.items.find((candidate) => candidate.id === itemId);
    if (checkbox.checked) {
      state.collected.add(itemId);
    } else {
      state.collected.delete(itemId);
    }
    saveProgress();
    setStatus(`${item?.name || 'Item'} marked ${checkbox.checked ? 'collected' : 'remaining'}.`);
    renderProgress();
    renderResults();
  };
  byId('collection-results').addEventListener('change', handleCheckbox);
  byId('run-results').addEventListener('change', handleCheckbox);
  byId('show-more-items').addEventListener('click', () => {
    state.itemLimit += PAGE_SIZE;
    renderCollection();
  });
  byId('show-more-groups').addEventListener('click', () => {
    state.groupLimit += GROUP_PAGE_SIZE;
    renderRun();
  });
  byId('toggle-route').addEventListener('click', () => {
    state.routeOptimized = !state.routeOptimized;
    byId('toggle-route').setAttribute('aria-pressed', String(state.routeOptimized));
    byId('toggle-route').textContent = state.routeOptimized ? 'Use alphabetical order' : 'Suggest pickup order';
    renderRun();
  });
  byId('export-progress').addEventListener('click', () => {
    const content = JSON.stringify({
      version: 1,
      exportedAt: new Date().toISOString(),
      collected: [...state.collected].sort(),
    }, null, 2);
    const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'xelden-progress.json';
    anchor.click();
    URL.revokeObjectURL(url);
    setStatus(`Exported ${state.collected.size} collected items.`);
  });
  byId('import-progress').addEventListener('click', () => byId('import-file').click());
  byId('import-file').addEventListener('change', async (event) => {
    const [file] = event.target.files;
    if (!file) return;
    try {
      const progress = validateProgress(
        JSON.parse(await file.text()),
        new Set(state.data.items.map((item) => item.id)),
      );
      state.collected = progress;
      saveProgress();
      renderAll();
      setStatus(`Imported ${state.collected.size} collected items.`);
    } catch (error) {
      setStatus(`Import failed: ${error.message}`, true);
    } finally {
      event.target.value = '';
    }
  });
  byId('reset-progress').addEventListener('click', () => {
    if (!state.collected.size || !window.confirm('Clear all collected items in this browser? Export a backup first if you need one.')) return;
    state.collected.clear();
    saveProgress();
    renderAll();
    setStatus('All collection progress was cleared.');
  });
}

async function init() {
  try {
    const response = await fetch('./data/tracker.json');
    if (!response.ok) throw new Error(`Data request failed with status ${response.status}`);
    state.data = await response.json();
    state.gracesById = new Map(state.data.graces.map((grace) => [grace.id, grace]));
    state.categoriesById = new Map(state.data.categories.map((category) => [category.id, category]));
    state.mapsById = new Map(state.data.maps.map((map) => [map.id, map]));
    loadProgress();
    renderSourceMeta();
    bindEvents();
    renderAll();
  } catch (error) {
    byId('source-meta').textContent = 'The tracker data could not be loaded.';
    byId('collection-results').innerHTML = `<div class="empty-state">${escapeHtml(error.message)} Serve the project through a static web server and try again.</div>`;
    setStatus(error.message, true);
  }
}

init();
