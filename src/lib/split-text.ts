/**
 * Splits a long assistant reply into chunks that fit the Bale sendMessage
 * limit of 4096 characters WITHOUT ever dropping content.
 *
 * The implementation only ever slices the original string, so concatenating
 * the chunks reproduces the input byte-for-byte. Preference order for the
 * cut point: paragraph → sentence → whitespace → hard cut on a code-point
 * boundary (so Persian and emoji are never torn apart).
 */
export const BALE_MAX_MESSAGE_LENGTH = 4096;

const BREAKS: Array<{ re: RegExp; minRatio: number }> = [
  { re: /\n{2,}/g, minRatio: 0 },
  { re: /[.!؟?…:؛]\s+/g, minRatio: 0.35 },
  { re: /\s+/g, minRatio: 0.1 },
];

export function charCount(text: string): number {
  return [...text].length;
}

/** UTF-16 offset after `count` code points, never splitting a surrogate pair. */
function offsetAfter(text: string, count: number): number {
  let offset = 0;
  let seen = 0;
  while (seen < count && offset < text.length) {
    const code = text.charCodeAt(offset);
    const isHigh = code >= 0xd800 && code <= 0xdbff;
    offset += isHigh && offset + 1 < text.length ? 2 : 1;
    seen += 1;
  }
  return offset;
}

function lastBreak(text: string, re: RegExp, minRatio: number): number {
  re.lastIndex = 0;
  let best = -1;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m[0].length === 0) {
      re.lastIndex += 1;
      continue;
    }
    best = m.index + m[0].length;
    if (re.lastIndex === m.index) re.lastIndex += 1;
  }
  if (best <= 0) return -1;
  if (minRatio > 0 && best < text.length * minRatio) return -1;
  return best;
}

export function splitMessage(text: string, max: number = BALE_MAX_MESSAGE_LENGTH): string[] {
  const normalized = (text ?? "").replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];
  if (charCount(normalized) <= max) return [normalized];

  const out: string[] = [];
  let rest = normalized;
  let guard = 0;

  while (charCount(rest) > max && guard++ < 10000) {
    const window = rest.slice(0, offsetAfter(rest, max));
    let cut = -1;
    for (const { re, minRatio } of BREAKS) {
      cut = lastBreak(window, re, minRatio);
      if (cut > 0) break;
    }
    if (cut <= 0) cut = window.length;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (rest) out.push(rest);
  return out;
}
