export interface PONumberFilterState {
  /** Free-text or batch-pasted PO numbers (comma, space, newline, or "123000-124000" range). */
  query: string;
  /** Optional lower numeric bound (inclusive). */
  from: string;
  /** Optional upper numeric bound (inclusive). */
  to: string;
  /** Auto-detected series bucket (e.g. "123xxx", "FM") or "all". */
  prefix: string;
  /** Only show POs that carry a buyer note or tracking note. */
  hasNoteOnly: boolean;
}

export const EMPTY_PO_NUMBER_FILTER: PONumberFilterState = {
  query: '',
  from: '',
  to: '',
  prefix: 'all',
  hasNoteOnly: false,
};

export interface POSeriesBucket {
  prefix: string;
  count: number;
}

export type ParsedPoToken =
  | { type: 'token'; value: string }
  | { type: 'range'; from: number; to: number };

const VI_COLLATOR = new Intl.Collator('vi', { numeric: true, sensitivity: 'base' });

function stripLeadingPoMarker(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const upper = trimmed.toUpperCase();
  if (upper.startsWith('PO-') || upper.startsWith('PO#') || upper.startsWith('PO ')) {
    return trimmed.slice(3).trim();
  }
  if (upper.startsWith('PO') && trimmed.length > 2 && /^\d/.test(trimmed.slice(2))) {
    return trimmed.slice(2).trim();
  }
  if (trimmed.startsWith('#')) {
    return trimmed.slice(1).trim();
  }
  return trimmed;
}

export function extractNumericValue(raw: string): number | null {
  const cleaned = stripLeadingPoMarker(raw);
  if (!cleaned) return null;
  let digits = '';
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned.charCodeAt(i);
    if (ch >= 48 && ch <= 57) {
      digits += cleaned[i];
    }
  }
  if (!digits || digits.length > 15) return null;
  const num = Number(digits);
  return Number.isFinite(num) ? num : null;
}

export function extractPoPrefixKey(cleanPoNumber: string): string | null {
  const s = stripLeadingPoMarker(cleanPoNumber);
  if (!s) return null;

  // Alphanumeric prefix like "FM-2026-01" or "HD2601"
  let alphaEnd = 0;
  while (alphaEnd < s.length) {
    const ch = s.charCodeAt(alphaEnd);
    const isLetter = (ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122);
    if (!isLetter) break;
    alphaEnd++;
  }
  if (alphaEnd >= 2 && alphaEnd < s.length) {
    return s.slice(0, alphaEnd).toUpperCase();
  }

  // Pure numeric ERP PO numbers (e.g. "122879" -> "122xxx", "4521" -> "45xx")
  if (/^\d+$/.test(s)) {
    if (s.length >= 5) return `${s.slice(0, 3)}xxx`;
    if (s.length === 4) return `${s.slice(0, 2)}xx`;
  }
  return null;
}

export function buildPoSeriesBuckets(cleanPoNumbers: string[]): POSeriesBucket[] {
  const map = new Map<string, number>();
  for (const poNum of cleanPoNumbers) {
    const key = extractPoPrefixKey(poNum);
    if (!key) continue;
    map.set(key, (map.get(key) || 0) + 1);
  }
  // Only surface series chips when the dataset spans at least 2 distinct series
  if (map.size < 2) return [];
  return Array.from(map.entries())
    .map(([prefix, count]) => ({ prefix, count }))
    .sort((a, b) => VI_COLLATOR.compare(a.prefix, b.prefix))
    .slice(0, 8);
}

export function getPoNumericBounds(cleanPoNumbers: string[]): { min: string; max: string } | null {
  let minNum = Infinity;
  let maxNum = -Infinity;
  let minLabel = '';
  let maxLabel = '';
  for (const poNum of cleanPoNumbers) {
    const num = extractNumericValue(poNum);
    if (num === null) continue;
    if (num < minNum) {
      minNum = num;
      minLabel = stripLeadingPoMarker(poNum);
    }
    if (num > maxNum) {
      maxNum = num;
      maxLabel = stripLeadingPoMarker(poNum);
    }
  }
  if (!Number.isFinite(minNum) || !Number.isFinite(maxNum)) return null;
  return { min: minLabel, max: maxLabel };
}

export function parsePoNumberTokens(query: string): ParsedPoToken[] {
  const trimmed = (query || '').trim();
  if (!trimmed) return [];
  const rawParts = trimmed.split(/[\s,;]+/).filter(Boolean);
  const tokens: ParsedPoToken[] = [];

  for (const part of rawParts) {
    // Support inline numeric range like "123000-124000" or "123000..124000"
    const sepIdx = part.indexOf('..') !== -1 ? part.indexOf('..') : part.indexOf('-');
    if (sepIdx > 0) {
      const sepLen = part.indexOf('..') !== -1 ? 2 : 1;
      const left = stripLeadingPoMarker(part.slice(0, sepIdx));
      const right = stripLeadingPoMarker(part.slice(sepIdx + sepLen));
      if (/^\d+$/.test(left) && /^\d+$/.test(right)) {
        const a = Number(left);
        const b = Number(right);
        if (Number.isFinite(a) && Number.isFinite(b)) {
          tokens.push({ type: 'range', from: Math.min(a, b), to: Math.max(a, b) });
          continue;
        }
      }
    }

    const normalized = stripLeadingPoMarker(part).toLowerCase();
    if (normalized) {
      tokens.push({ type: 'token', value: normalized });
    }
  }
  return tokens;
}

export function hasActivePoNumberFilter(filter: PONumberFilterState): boolean {
  return Boolean(
    filter.query.trim() ||
      filter.from.trim() ||
      filter.to.trim() ||
      filter.prefix !== 'all' ||
      filter.hasNoteOnly
  );
}

export function matchesPoNumberFilter(
  cleanPoNumber: string,
  hasNote: boolean,
  filter: PONumberFilterState
): boolean {
  if (filter.hasNoteOnly && !hasNote) return false;

  if (filter.prefix !== 'all') {
    if (extractPoPrefixKey(cleanPoNumber) !== filter.prefix) return false;
  }

  const fromNum = extractNumericValue(filter.from);
  const toNum = extractNumericValue(filter.to);
  if (fromNum !== null || toNum !== null) {
    const poNum = extractNumericValue(cleanPoNumber);
    if (poNum === null) return false;
    const low = fromNum !== null && toNum !== null ? Math.min(fromNum, toNum) : fromNum;
    const high = fromNum !== null && toNum !== null ? Math.max(fromNum, toNum) : toNum;
    if (low !== null && poNum < low) return false;
    if (high !== null && poNum > high) return false;
  }

  const tokens = parsePoNumberTokens(filter.query);
  if (tokens.length > 0) {
    const lowerPo = cleanPoNumber.toLowerCase();
    const poNum = extractNumericValue(cleanPoNumber);
    const matchedAny = tokens.some((tok) => {
      if (tok.type === 'range') {
        return poNum !== null && poNum >= tok.from && poNum <= tok.to;
      }
      return lowerPo.includes(tok.value);
    });
    if (!matchedAny) return false;
  }

  return true;
}
