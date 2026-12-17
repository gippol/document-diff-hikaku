import { diffArrays } from 'diff';
import type { DiffGranularity, InlineToken } from '../types';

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

  const oldParts = tokenizeText(oldText, granularity);
  const newParts = tokenizeText(newText, granularity);

  const isWhitespaceOnly = (s: string) => /^[\s\u3000]+$/.test(s);

  const comparator = ignoreWhitespace
    ? (a: string, b: string) => a.replace(/[\s\u3000]+/g, '') === b.replace(/[\s\u3000]+/g, '')
    : undefined;

  const changes = diffArrays(oldParts, newParts, comparator ? { comparator } : undefined);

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
export function estimateSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  if (!a || !b) return 0;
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
