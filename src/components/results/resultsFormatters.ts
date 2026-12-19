import { formatEntityDisplayName, normalizeUnicodeAndDashes } from '../../services/textSanitizers';

export const toRomanNumeral = (num: number): string => {
  const n = Math.floor(Number(num));
  if (isNaN(n) || n <= 0) return String(num);

  const romanMap: [number, string][] = [
    [1000, 'M'],
    [900, 'CM'],
    [500, 'D'],
    [400, 'CD'],
    [100, 'C'],
    [90, 'XC'],
    [50, 'L'],
    [40, 'XL'],
    [10, 'X'],
    [9, 'IX'],
    [5, 'V'],
    [4, 'IV'],
    [1, 'I'],
  ];

  let remaining = n;
  let res = '';
  for (const [val, letter] of romanMap) {
    while (remaining >= val) {
      res += letter;
      remaining -= val;
    }
  }
  return res || String(num);
};

export function getPreviewText(text: string, maxWords = 7): string {
  const words = (text || '').trim().split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return words.join(' ');
  return `${words.slice(0, maxWords).join(' ')}...`;
}

export function normalizeDisplaySheet(sheet?: Record<string, string>): Record<string, string> {
  const cleaned: Record<string, string> = {};
  for (const [rawKey, rawVal] of Object.entries(sheet || {})) {
    const label = formatEntityDisplayName(rawKey) || rawKey.trim();
    const val = normalizeUnicodeAndDashes(String(rawVal || ''));
    if (label && val && !cleaned[label]) {
      cleaned[label] = val;
    }
  }
  return cleaned;
}
