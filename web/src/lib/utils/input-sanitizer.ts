const DANGEROUS_BLOCK_TAG_PATTERN =
  /<\s*(script|style|iframe|object|embed|svg|math)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi;
const HTML_TAG_PATTERN = /<\/?[^>]+>/g;
const INLINE_EVENT_HANDLER_PATTERN = /\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
const JAVASCRIPT_URI_PATTERN = /(?:href|src)\s*=\s*(?:"\s*javascript:[^"]*"|'\s*javascript:[^']*')/gi;

export function sanitizeStoredText(value: string): string {
  return value
    .replace(DANGEROUS_BLOCK_TAG_PATTERN, " ")
    .replace(HTML_TAG_PATTERN, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function sanitizeRichContent(value: string): string {
  return value
    .replace(DANGEROUS_BLOCK_TAG_PATTERN, " ")
    .replace(INLINE_EVENT_HANDLER_PATTERN, "")
    .replace(JAVASCRIPT_URI_PATTERN, "")
    .trim();
}

