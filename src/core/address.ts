// ISO 3166-1 alpha-2 plus XK (Kosovo), the code used by the connected geocoders.
export const COUNTRY_CODES = [
  'ad', 'ae', 'af', 'ag', 'ai', 'al', 'am', 'ao', 'aq', 'ar', 'as', 'at', 'au', 'aw', 'ax', 'az', 'ba', 'bb', 'bd',
  'be', 'bf', 'bg', 'bh', 'bi', 'bj', 'bl', 'bm', 'bn', 'bo', 'bq', 'br', 'bs', 'bt', 'bv', 'bw', 'by', 'bz', 'ca',
  'cc', 'cd', 'cf', 'cg', 'ch', 'ci', 'ck', 'cl', 'cm', 'cn', 'co', 'cr', 'cu', 'cv', 'cw', 'cx', 'cy', 'cz', 'de',
  'dj', 'dk', 'dm', 'do', 'dz', 'ec', 'ee', 'eg', 'eh', 'er', 'es', 'et', 'fi', 'fj', 'fk', 'fm', 'fo', 'fr', 'ga',
  'gb', 'gd', 'ge', 'gf', 'gg', 'gh', 'gi', 'gl', 'gm', 'gn', 'gp', 'gq', 'gr', 'gs', 'gt', 'gu', 'gw', 'gy', 'hk',
  'hm', 'hn', 'hr', 'ht', 'hu', 'id', 'ie', 'il', 'im', 'in', 'io', 'iq', 'ir', 'is', 'it', 'je', 'jm', 'jo', 'jp',
  'ke', 'kg', 'kh', 'ki', 'km', 'kn', 'kp', 'kr', 'kw', 'ky', 'kz', 'la', 'lb', 'lc', 'li', 'lk', 'lr', 'ls', 'lt',
  'lu', 'lv', 'ly', 'ma', 'mc', 'md', 'me', 'mf', 'mg', 'mh', 'mk', 'ml', 'mm', 'mn', 'mo', 'mp', 'mq', 'mr', 'ms',
  'mt', 'mu', 'mv', 'mw', 'mx', 'my', 'mz', 'na', 'nc', 'ne', 'nf', 'ng', 'ni', 'nl', 'no', 'np', 'nr', 'nu', 'nz',
  'om', 'pa', 'pe', 'pf', 'pg', 'ph', 'pk', 'pl', 'pm', 'pn', 'pr', 'ps', 'pt', 'pw', 'py', 'qa', 're', 'ro', 'rs',
  'ru', 'rw', 'sa', 'sb', 'sc', 'sd', 'se', 'sg', 'sh', 'si', 'sj', 'sk', 'sl', 'sm', 'sn', 'so', 'sr', 'ss', 'st',
  'sv', 'sx', 'sy', 'sz', 'tc', 'td', 'tf', 'tg', 'th', 'tj', 'tk', 'tl', 'tm', 'tn', 'to', 'tr', 'tt', 'tv', 'tw',
  'tz', 'ua', 'ug', 'um', 'us', 'uy', 'uz', 'va', 'vc', 've', 'vg', 'vi', 'vn', 'vu', 'wf', 'ws', 'xk', 'ye', 'yt',
  'za', 'zm', 'zw',
] as const;
export type CountryCode = typeof COUNTRY_CODES[number];

export interface Address {
  readonly country: CountryCode;
  readonly city: string;
  readonly street: string;
  readonly house: string;
  readonly region?: string;
}

export interface AddressCandidate {
  readonly country: CountryCode;
  readonly city: string;
  readonly street: string;
  readonly house: string;
  readonly region?: string;
  readonly postcode: string;
  readonly confidence?: number;
  readonly quality?: { readonly source: 'photon'; readonly explicitAddress: boolean }
    | { readonly source: 'dadata'; readonly qc: number; readonly qcHouse: number; readonly qcComplete: number;
      readonly actuality: string; readonly houseId: string; readonly unparsed: boolean };
  readonly resultType: string;
  readonly formatted: string;
  readonly requiresPostcodeConfirmation?: boolean;
}

export type LookupErrorCode = 'missing_key' | 'unauthorized' | 'balance' | 'quota' | 'timeout' | 'offline' | 'http' | 'service' | 'storage' | 'invalid_response';
export type LookupResult =
  | { readonly kind: 'confirmed'; readonly candidate: AddressCandidate }
  | { readonly kind: 'ambiguous'; readonly candidates: readonly AddressCandidate[] }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'incomplete' }
  | { readonly kind: 'unsupported' }
  | { readonly kind: 'error'; readonly code: LookupErrorCode };

const COUNTRY_CODE_SET = new Set<string>(COUNTRY_CODES);
export function isCountryCode(value: unknown): value is CountryCode {
  return typeof value === 'string' && COUNTRY_CODE_SET.has(value);
}

export function isAddress(value: unknown): value is Address {
  if (typeof value !== 'object' || value === null) return false;
  const fields = value as Record<string, unknown>;
  return isCountryCode(fields.country)
    && ['city', 'street', 'house'].every((field) => typeof fields[field] === 'string' && (fields[field] as string).length <= 180)
    && (fields.region === undefined || (typeof fields.region === 'string' && fields.region.length <= 180));
}
