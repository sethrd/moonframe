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

// Common additional mounts. Focal lengths are physical; compatibility is not inferred.
const additional = [
 ['Canon RF 100-500mm F4.5-7.1 L IS USM',100,500,'RF',7.1],
 ['Canon RF 200-800mm F6.3-9 IS USM',200,800,'RF',9],
 ['Canon RF 600mm F11 IS STM',600,600,'RF',11],
 ['Canon RF 800mm F11 IS STM',800,800,'RF',11],
 ['Sony FE 200-600mm F5.6-6.3 G OSS',200,600,'E',6.3],
 ['Sony FE 100-400mm F4.5-5.6 GM OSS',100,400,'E',5.6],
 ['Sony E 70-350mm F4.5-6.3 G OSS',70,350,'E',6.3],
 ['Sony FE 70-200mm F2.8 GM OSS II',70,200,'E',2.8],
 ['Nikon NIKKOR Z 180-600mm F5.6-6.3 VR',180,600,'Z',6.3],
 ['Nikon NIKKOR Z 100-400mm F4.5-5.6 VR S',100,400,'Z',5.6],
 ['Nikon NIKKOR Z 600mm F6.3 VR S',600,600,'Z',6.3],
 ['Fujifilm XF 100-400mm F4.5-5.6 R LM OIS WR',100,400,'X',5.6],
 ['Fujifilm XF 150-600mm F5.6-8 R LM OIS WR',150,600,'X',8],
 ['Fujifilm GF 500mm F5.6 R LM OIS WR',500,500,'G',5.6],
 ['OM System M.Zuiko 100-400mm F5-6.3 IS',100,400,'MFT',6.3],
 ['OM System M.Zuiko 150-400mm F4.5 TC1.25x IS PRO',150,400,'MFT',4.5],
 ['Panasonic Leica DG 100-400mm F4-6.3',100,400,'MFT',6.3],
 ['Sigma 150-600mm F5-6.3 DG DN OS Sports',150,600,'E / L',6.3],
 ['Tamron 150-500mm F5-6.7 Di III VC VXD',150,500,'E / X / Z',6.7],
];
const searchable = [...catalog,...additional].map(([name, min, max, mount, widestAperture]) => ({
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
