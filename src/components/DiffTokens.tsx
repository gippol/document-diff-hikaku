import React from 'react';
import type { InlineToken, TextLineInfo } from '../core/types';

const MAX_SEARCH_QUERY_LENGTH = 200;

function highlightSearch(text: string, query: string): React.ReactNode {
  const trimmed = query.trim().slice(0, MAX_SEARCH_QUERY_LENGTH);
  if (!trimmed) return text;
  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(${escaped})`, 'gi');
  const parts = text.split(regex);
  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <mark key={idx} className="search-hit">
        {part}
      </mark>
    ) : (
      <React.Fragment key={idx}>{part}</React.Fragment>
    )
  );
}

interface DiffTokensProps {
  tokens?: InlineToken[];
  fallbackText: string;
  searchQuery?: string;
}

export const DiffTokens: React.FC<DiffTokensProps> = ({
  tokens,
  fallbackText,
  searchQuery = '',
}) => {
  if (!tokens || tokens.length === 0) {
    return <>{highlightSearch(fallbackText, searchQuery)}</>;
  }

  return (
    <>
      {tokens.map((tok, idx) => {
        const content = highlightSearch(tok.text, searchQuery);
        if (tok.type === 'added') {
          return (
            <mark key={idx} className="tok-add">
              {content}
            </mark>
          );
        }
        if (tok.type === 'removed') {
          return (
            <mark key={idx} className="tok-del">
              {content}
            </mark>
          );
        }
        return <React.Fragment key={idx}>{content}</React.Fragment>;
      })}
    </>
  );
};

interface LineMetaBadgesProps {
  info?: TextLineInfo;
  searchQuery?: string;
}

export const LineMetaBadges: React.FC<LineMetaBadgesProps> = ({ info, searchQuery = '' }) => {
  if (!info) return null;
  if (!info.headingLevel && !info.noteLabel && !info.noteAnchor) return null;

  return (
    <div className="line-meta-row">
      {info.headingLevel ? <span className="badge-heading">H{info.headingLevel}</span> : null}
      {info.noteLabel ? (
        <span className="badge-note">{highlightSearch(info.noteLabel, searchQuery)}</span>
      ) : null}
      {info.noteAnchor ? (
        <span className="badge-anchor">
          対象: 「{highlightSearch(info.noteAnchor, searchQuery)}」
        </span>
      ) : null}
    </div>
  );
};
