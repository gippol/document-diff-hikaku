import { diffArrays } from 'diff';
import type { DiffGranularity, InlineToken } from '../types';

const MAX_INLINE_DIFF_TOKENS = 4_000;
const MAX_INLINE_EDIT_LENGTH = 2_000;
const MAX_SIMILARITY_CHARS = 2_000;

const wordSegmenter =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? new Intl.Segmenter('ja', { granularity: 'word' })
    : null;

const graphemeSegmenter =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? new Intl.Segmenter('ja', { granularity: 'grapheme' })
    : null;

export function tokenizeText(text: string, granularity: DiffGranularity): string[] {
  if (!text) return [];
  if (granularity === 'char') {
    if (graphemeSegmenter) {
      return Array.from(graphemeSegmenter.segment(text), (s) => s.segment);
    }
    return Array.from(text);
  }

  // Word-level segmentation with Japanese support
  if (wordSegmenter) {
    return Array.from(wordSegmenter.segment(text), (s) => s.segment);
  }
  return text.split(/(\s+|[、。,.!?;:()（）「」『』【】])/g).filter(Boolean);
}

function mergeAdjacentTokens(tokens: InlineToken[]): InlineToken[] {
  const merged: InlineToken[] = [];
  for (const t of tokens) {
    if (!t.text) continue;
    const prev = merged[merged.length - 1];
    if (prev && prev.type === t.type) {
      prev.text += t.text;
    } else {
      merged.push({ ...t });
    }
  }
  return merged;
}

export interface InlineDiffResult {
  oldTokens: InlineToken[];
  newTokens: InlineToken[];
  similarity: number;
}

function fallbackPrefixSuffixDiff(oldText: string, newText: string): InlineDiffResult {
  let prefix = 0;
  const minLen = Math.min(oldText.length, newText.length);
  while (prefix < minLen && oldText.charCodeAt(prefix) === newText.charCodeAt(prefix)) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    oldText.charCodeAt(oldText.length - 1 - suffix) ===
      newText.charCodeAt(newText.length - 1 - suffix)
  ) {
    suffix += 1;
  }

  const oldTokens: InlineToken[] = [];
  const newTokens: InlineToken[] = [];

  if (prefix > 0) {
    const p = oldText.slice(0, prefix);
    oldTokens.push({ text: p, type: 'equal' });
    newTokens.push({ text: p, type: 'equal' });
  }
  const oldMid = oldText.slice(prefix, oldText.length - suffix);
  const newMid = newText.slice(prefix, newText.length - suffix);
  if (oldMid) oldTokens.push({ text: oldMid, type: 'removed' });
  if (newMid) newTokens.push({ text: newMid, type: 'added' });
  if (suffix > 0) {
    const s = oldText.slice(oldText.length - suffix);
    oldTokens.push({ text: s, type: 'equal' });
    newTokens.push({ text: s, type: 'equal' });
  }

  const denom = Math.max(oldText.length, newText.length, 1);
  return {
    oldTokens: mergeAdjacentTokens(oldTokens),
    newTokens: mergeAdjacentTokens(newTokens),
    similarity: (prefix + suffix) / denom,
  };
}

export function computeInlineDiff(
  oldText: string,
  newText: string,
  granularity: DiffGranularity,
  ignoreWhitespace = false
): InlineDiffResult {
  if (oldText === newText) {
    const token: InlineToken[] = oldText ? [{ text: oldText, type: 'equal' }] : [];
    return { oldTokens: token, newTokens: token, similarity: 1 };
  }

  // Guard against algorithmic complexity DoS on extremely long paragraphs
  if (oldText.length + newText.length > MAX_INLINE_DIFF_TOKENS * 8) {
    return fallbackPrefixSuffixDiff(oldText, newText);
  }

  const oldParts = tokenizeText(oldText, granularity);
  const newParts = tokenizeText(newText, granularity);

  if (oldParts.length + newParts.length > MAX_INLINE_DIFF_TOKENS) {
    return fallbackPrefixSuffixDiff(oldText, newText);
  }

  const isWhitespaceOnly = (s: string) => /^[\s\u3000]+$/.test(s);

  const comparator = ignoreWhitespace
    ? (a: string, b: string) => a.replace(/[\s\u3000]+/g, '') === b.replace(/[\s\u3000]+/g, '')
    : undefined;

  const changes = diffArrays(oldParts, newParts, {
    ...(comparator ? { comparator } : {}),
    maxEditLength: MAX_INLINE_EDIT_LENGTH,
  });

  if (!changes) {
    return fallbackPrefixSuffixDiff(oldText, newText);
  }

  const oldTokens: InlineToken[] = [];
  const newTokens: InlineToken[] = [];
  let oldCursor = 0;
  let newCursor = 0;
  let equalLen = 0;
  let totalOldLen = 0;
  let totalNewLen = 0;

  for (const part of changes) {
    const count = part.value.length;
    if (part.added) {
      const joined = newParts.slice(newCursor, newCursor + count).join('');
      newCursor += count;
      const tokType = ignoreWhitespace && isWhitespaceOnly(joined) ? 'equal' : 'added';
      newTokens.push({ text: joined, type: tokType });
      if (tokType === 'equal') equalLen += joined.length;
      totalNewLen += joined.length;
    } else if (part.removed) {
      const joined = oldParts.slice(oldCursor, oldCursor + count).join('');
      oldCursor += count;
      const tokType = ignoreWhitespace && isWhitespaceOnly(joined) ? 'equal' : 'removed';
      oldTokens.push({ text: joined, type: tokType });
      if (tokType === 'equal') equalLen += joined.length;
      totalOldLen += joined.length;
    } else {
      const oldJoined = oldParts.slice(oldCursor, oldCursor + count).join('');
      const newJoined = newParts.slice(newCursor, newCursor + count).join('');
      oldCursor += count;
      newCursor += count;
      oldTokens.push({ text: oldJoined, type: 'equal' });
      newTokens.push({ text: newJoined, type: 'equal' });
      equalLen += Math.max(oldJoined.length, newJoined.length);
      totalOldLen += oldJoined.length;
      totalNewLen += newJoined.length;
    }
  }

  const denom = Math.max(totalOldLen, totalNewLen, 1);
  return {
    oldTokens: mergeAdjacentTokens(oldTokens),
    newTokens: mergeAdjacentTokens(newTokens),
    similarity: equalLen / denom,
  };
}

/**
 * Fast similarity estimator using character bigrams (Dice coefficient) for pairing modified lines/rows.
 */
export function estimateSimilarity(rawA: string, rawB: string): number {
  if (rawA === rawB) return 1;
  if (!rawA || !rawB) return 0;
  const a = rawA.length > MAX_SIMILARITY_CHARS ? rawA.slice(0, MAX_SIMILARITY_CHARS) : rawA;
  const b = rawB.length > MAX_SIMILARITY_CHARS ? rawB.slice(0, MAX_SIMILARITY_CHARS) : rawB;
  if (a.length < 2 || b.length < 2) {
    return a === b ? 1 : 0;
  }

  const bigramsA = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2);
    bigramsA.set(bg, (bigramsA.get(bg) ?? 0) + 1);
  }

  let intersection = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    const count = bigramsA.get(bg) ?? 0;
    if (count > 0) {
      intersection += 1;
      bigramsA.set(bg, count - 1);
    }
  }

  return (2 * intersection) / (a.length - 1 + (b.length - 1));
}
