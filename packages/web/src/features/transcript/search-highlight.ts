export interface SearchHighlightSegment {
  text: string;
  highlighted: boolean;
}

export function splitSearchHighlights(text: string, query?: string): SearchHighlightSegment[] {
  if (!text) {
    return [];
  }

  const needle = query?.trim();
  if (!needle) {
    return [{ text, highlighted: false }];
  }

  const lowerText = text.toLowerCase();
  const lowerNeedle = needle.toLowerCase();
  const segments: SearchHighlightSegment[] = [];
  let cursor = 0;
  let index = lowerText.indexOf(lowerNeedle, cursor);

  while (index !== -1) {
    if (index > cursor) {
      segments.push({ text: text.slice(cursor, index), highlighted: false });
    }
    segments.push({
      text: text.slice(index, index + needle.length),
      highlighted: true,
    });
    cursor = index + needle.length;
    index = lowerText.indexOf(lowerNeedle, cursor);
  }

  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), highlighted: false });
  }

  return segments;
}
