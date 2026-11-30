const ID_RE = /^[a-z0-9_]{2,16}$/;
const ACTION_RE = /^[\x20-\x7E]{1,20}$/;
const ALLOWED_STYLES = new Set(['primary', 'success', 'danger', undefined]);
const REQUIRED_METHODS = [
  'createInitialState',
  'getActionButtons',
  'handleAction',
  'handleTimeout',
  'formatWidgetData',
  'formatGroupSummary',
];

const registry = new Map();

export function validateActionButtons(rows) {
  if (!Array.isArray(rows)) {
    throw new Error('Action buttons must be an array of rows');
  }
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    if (!Array.isArray(row)) {
      throw new Error(`Action button row ${r} must be an array`);
    }
    for (let c = 0; c < row.length; c++) {
      const btn = row[c];
      if (!btn || typeof btn !== 'object') {
        throw new Error(`Action button [${r}][${c}] must be an object`);
      }
      if (typeof btn.text !== 'string' || btn.text.trim() === '') {
        throw new Error(`Action button [${r}][${c}] requires non-empty text`);
      }
      if (typeof btn.action !== 'string' || !ACTION_RE.test(btn.action)) {
        throw new Error(`Action button [${r}][${c}] action must be 1-20 printable ASCII chars`);
      }
      if (!ALLOWED_STYLES.has(btn.style)) {
        throw new Error(`Invalid button style "${btn.style}"; allowed: primary, success, danger, or omitted`);
      }
    }
  }
  return true;
}

export function registerGame(plugin) {
  if (!plugin || typeof plugin !== 'object') {
    throw new Error('Plugin must be an object');
  }
  if (typeof plugin.id !== 'string' || !ID_RE.test(plugin.id)) {
    throw new Error(`Invalid plugin id: ${String(plugin.id)}`);
  }
  if (registry.has(plugin.id)) {
    throw new Error(`Duplicate plugin id: ${plugin.id}`);
  }
  if (typeof plugin.name !== 'string' || plugin.name.trim() === '') {
    throw new Error('Plugin requires non-empty name');
  }
  if (typeof plugin.emoji !== 'string' || plugin.emoji.trim() === '') {
    throw new Error('Plugin requires non-empty emoji');
  }
  if (plugin.kind !== 'widget' && plugin.kind !== 'sticker') {
    throw new Error(`Invalid plugin kind: ${String(plugin.kind)}`);
  }
  if (typeof plugin.cashoutEligible !== 'boolean') {
    throw new Error('Plugin cashoutEligible must be a boolean');
  }
  if (plugin.kind === 'sticker' && plugin.cashoutEligible !== false) {
    throw new Error('Sticker plugins must set cashoutEligible to false');
  }
  if (typeof plugin.hidden !== 'boolean') {
    throw new Error('Plugin hidden must be a boolean');
  }
  if (!Number.isInteger(plugin.minPlayers) || plugin.minPlayers < 1) {
    throw new Error('Plugin minPlayers must be an integer >= 1');
  }
  if (!Number.isInteger(plugin.maxPlayers) || plugin.maxPlayers < plugin.minPlayers || plugin.maxPlayers > 8) {
    throw new Error('Plugin maxPlayers must be an integer between minPlayers and 8');
  }
  if (!Number.isInteger(plugin.minBet) || plugin.minBet < 1) {
    throw new Error('Plugin minBet must be an integer >= 1');
  }
  if (!Number.isInteger(plugin.maxBet) || plugin.maxBet < plugin.minBet) {
    throw new Error('Plugin maxBet must be an integer >= minBet');
  }
  if (!Number.isInteger(plugin.turnTimeoutSec) || plugin.turnTimeoutSec < 10) {
    throw new Error('Plugin turnTimeoutSec must be an integer >= 10');
  }
  if (plugin.kind === 'widget') {
    if (typeof plugin.widgetHtml !== 'string' || plugin.widgetHtml.trim() === '') {
      throw new Error('Widget plugins require non-empty widgetHtml');
    }
  } else {
    if (plugin.widgetHtml !== null) {
      throw new Error('Sticker plugins must set widgetHtml to null');
    }
    if (plugin.resultWidgetHtml !== undefined && plugin.resultWidgetHtml !== null) {
      if (typeof plugin.resultWidgetHtml !== 'string' || plugin.resultWidgetHtml.trim() === '') {
        throw new Error('Sticker plugin resultWidgetHtml must be a non-empty string when provided');
      }
    }
  }

  for (const method of REQUIRED_METHODS) {
    if (typeof plugin[method] !== 'function') {
      throw new Error(`Plugin missing required method: ${method}`);
    }
  }

  registry.set(plugin.id, plugin);
  return plugin;
}

export function getGame(id) {
  return registry.get(id) ?? null;
}

export function listVisibleGames() {
  return [...registry.values()].filter((plugin) => !plugin.hidden);
}

export function listAllGames() {
  return [...registry.values()];
}

export function clearRegistryForTest() {
  registry.clear();
}
