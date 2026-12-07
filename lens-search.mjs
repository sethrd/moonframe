import catalog from './vendor/lenses.mjs';

function normalize(value) {
  return value.toLowerCase()
    .replace(/\b(?:rokinon|bower)\b/g, 'samyang')
    .replace(/\bf\s*\/?\s*(?=\d)/g, 'f')
    .replace(/\b(\d+(?:\.\d+)?)\s*mm?\b/g, '$1')
    .replace(/[\p{Pd}/|]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const searchable = catalog.map(([name, min, max, mount, widestAperture]) => ({
  name, min, max, mount, widestAperture,
  search: normalize(name + ' ' + mount),
}));

export function matchLenses(query) {
  const normalized = normalize(query);
  if (normalized.length < 2) return [];
  const tokens = normalized.split(' ');
  // Allow a partially typed last focal length without matching digits in the middle of another number.
  const matches = tokens.map((token, index) => {
    if (!/^\d+(?:\.\d+)?$/.test(token)) return token;
    const suffix = index === tokens.length - 1 && !/\d\s*mm?\s*$/i.test(query) ? '[0-9]*' : '';
    return new RegExp('(?:^| )' + token.replace('.', '\\.') + suffix + '(?: |$)');
  });
  return searchable.filter(lens => matches.every(term => typeof term === 'string' ?
    lens.search.includes(term) : term.test(lens.search)))
    .sort((a, b) => Number(b.search.includes(normalized)) - Number(a.search.includes(normalized)))
    .slice(0, 8);
}
