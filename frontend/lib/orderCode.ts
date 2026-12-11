export function formatOrderCode(
  orderId?: string | null,
  fallbackId?: string | null,
): string {
  const clean = (value?: string | null) => {
    if (!value) return "";
    return String(value)
      .trim()
      .replace(/^(deliv_|track_|#)/i, "");
  };

  const primary = clean(orderId);
  const fallback = clean(fallbackId);
  const source = primary || fallback;
  if (!source) return "#------";
  return `#${source.slice(-6).toUpperCase()}`;
}
