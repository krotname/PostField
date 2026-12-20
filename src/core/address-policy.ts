import type { Address, AddressCandidate, CountryCode, LookupResult } from './address.js';

function normalizeWords(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase('ru').replace(/ё/gu, 'е').replace(/[.,]/gu, ' ').replace(/\s+/gu, ' ').trim();
}

// A district written beside the street ("жилой район X", "мкр X", "X район") does not change the street itself.
const district = /^(?:(?:жилой\s+район|жилрайон|ж\/р|микрорайон|мкрн?|район|р-н)\.?\s+\S.*|\S.*\s+(?:район|р-н|микрорайон|мкр)\.?)$/u;

function withoutDistricts(value: string): string {
  const parts = value.split(',').map((part) => part.trim()).filter(Boolean);
  const kept = parts.filter((part) => !district.test(part.normalize('NFKC').toLocaleLowerCase('ru')));
  return kept.length > 0 && kept.length < parts.length ? kept.join(', ') : value;
}

// Matching ignores a district beside the street; the address key keeps it so a changed district is a new address.
export function normalizeComponent(value: string, kind: 'city' | 'street' | 'house', country: CountryCode): string {
  return canonicalComponent(country === 'ru' && kind === 'street' ? withoutDistricts(value) : value, kind, country);
}

function canonicalComponent(source: string, kind: 'city' | 'street' | 'house', country: CountryCode): string {
  let result = kind === 'house' ? source.normalize('NFKC').toLocaleLowerCase('ru').trim() : normalizeWords(source);
  if (country === 'ru') {
    if (kind === 'city') result = result.replace(/^(?:город|г)\s+/u, '');
    if (kind === 'street') result = result.replace(/^(?:улица|ул)\s+/u, '').replace(/\s+(?:улица|ул)$/u, '');
    if (kind === 'house') result = result.replace(/^(?:дом|д)\.?\s*/u, '').replace(/\s*корп(?:ус)?\.?\s*/gu, 'к').replace(/\s*стр(?:оение)?\.?\s*/gu, 'с');
  }
  return kind === 'house' ? result.replace(/\s/gu, '') : result;
}

export function isCompleteAddress(address: Address): boolean {
  return [address.city, address.street, address.house].every((part) => part.trim().length > 0);
}

export function normalizePostcode(country: CountryCode, value: string): string | null {
  const code = value.trim().toUpperCase();
  switch (country) {
    case 'ru': return /^\d{6}$/u.test(code) ? code : null;
    case 'us': return /^\d{5}(?:-\d{4})?$/u.test(code) ? code : null;
    case 'de': return /^\d{5}$/u.test(code) ? code : null;
    case 'ca': {
      const compact = code.replace(/\s/gu, '');
      return /^[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z]\d[ABCEGHJ-NPRSTV-Z]\d$/u.test(compact)
        ? `${compact.slice(0, 3)} ${compact.slice(3)}` : null;
    }
    case 'gb': {
      const compact = code.replace(/\s/gu, '');
      return /^(?:GIR0AA|(?:[A-PR-UWYZ]\d\d?|[A-PR-UWYZ][A-HK-Y]\d\d?|[A-PR-UWYZ]\d[A-HJKPSTUW]|[A-PR-UWYZ][A-HK-Y]\d[ABEHMNPRVWXY])\d[ABD-HJLNP-UW-Z]{2})$/u.test(compact)
        ? `${compact.slice(0, -3)} ${compact.slice(-3)}` : null;
    }
    case 'kz': return /^\d{6}$/u.test(code) ? code : null;
    default: {
      // Other connected geocoders use their own national formats. Accept a
      // conservative postal token instead of pretending there is one standard.
      const compact = code.replace(/\s+/gu, ' ');
      if (compact.length < 2 || compact.length > 12) return null;
      return /^[\p{L}\p{N}][\p{L}\p{N} -]*[\p{L}\p{N}]$/u.test(compact) ? compact : null;
    }
  }
}

export function addressKey(address: Address): string {
  return JSON.stringify([address.country, normalizeComponent(address.city, 'city', address.country),
    canonicalComponent(address.street, 'street', address.country), normalizeComponent(address.house, 'house', address.country), address.region?.trim() ?? '']);
}

export function classifyCandidates(address: Address, candidates: readonly AddressCandidate[]): LookupResult {
  const unique = [...new Map(candidates.filter((candidate) => candidate.country === address.country
    && normalizePostcode(candidate.country, candidate.postcode) !== null)
    .map((candidate) => [JSON.stringify([candidate.country, candidate.city, candidate.street, candidate.house, candidate.region, candidate.postcode,
      candidate.requiresPostcodeConfirmation === true, candidate.confidence, candidate.resultType, candidate.quality]), candidate])).values()];
  if (unique.length === 0) return { kind: 'not_found' };
  const exact = unique.filter((candidate) => (!address.region?.trim() || (!!candidate.region && normalizeWords(address.region) === normalizeWords(candidate.region)))
    && (['city', 'street', 'house'] as const).every((part) => normalizeComponent(address[part], part, address.country)
      === normalizeComponent(candidate[part], part, address.country)));
  const reliable = (candidate: AddressCandidate): boolean => {
    const quality = candidate.quality;
    return quality?.source === 'photon' ? quality.explicitAddress
      : quality?.source === 'dadata' ? quality.qc === 0 && quality.qcHouse === 2 && [0, 5].includes(quality.qcComplete)
        && quality.actuality === '0' && !!quality.houseId && !quality.unparsed
        : candidate.confidence === 1 && candidate.resultType === 'building';
  };
  const source = exact[0]?.quality?.source;
  // Photon and DaData judge only the exact records; Geoapify neighbours must agree on the same postcode.
  const scope = source === 'photon' || source === 'dadata' ? exact : unique;
  const postcodes = new Set(scope.map((candidate) => normalizePostcode(candidate.country, candidate.postcode)));
  const candidate = exact.find(reliable);
  if (postcodes.size === 1 && candidate && scope.every((record) => record.requiresPostcodeConfirmation !== true)) {
    return { kind: 'confirmed', candidate: { ...candidate, postcode: normalizePostcode(candidate.country, candidate.postcode) ?? candidate.postcode } };
  }
  return { kind: 'ambiguous', candidates: unique };
}
