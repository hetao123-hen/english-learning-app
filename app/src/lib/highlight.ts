const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export interface HighlightPart {
  text: string;
  highlighted: boolean;
}

export function buildHighlightedParts(content: string, words: string[]): HighlightPart[] {
  const cleaned = words.map((word) => word.trim()).filter(Boolean);
  if (!cleaned.length || !content) {
    return [{ text: content, highlighted: false }];
  }

  const pattern = cleaned.map(escapeRegex).join("|");
  const regex = new RegExp(`\\b(${pattern})\\b`, "gi");
  const parts: HighlightPart[] = [];
  let lastIndex = 0;

  for (const match of content.matchAll(regex)) {
    const index = match.index ?? 0;
    if (index > lastIndex) {
      parts.push({ text: content.slice(lastIndex, index), highlighted: false });
    }

    parts.push({ text: match[0], highlighted: true });
    lastIndex = index + match[0].length;
  }

  if (lastIndex < content.length) {
    parts.push({ text: content.slice(lastIndex), highlighted: false });
  }

  return parts.length ? parts : [{ text: content, highlighted: false }];
}

