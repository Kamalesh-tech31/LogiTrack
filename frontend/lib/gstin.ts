export const GSTIN_FORMAT_REGEX =
  /^(0[1-9]|[12][0-9]|3[0-8]|97|99)[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export interface GstinFormatResult {
  valid: boolean;
  normalized: string;
  error?: string;
}

export function normalizeGstin(raw?: string | null): string {
  return String(raw || "")
    .trim()
    .replace(/\s+/g, "")
    .toUpperCase();
}

export function validateGstinFormat(raw?: string | null): GstinFormatResult {
  const normalized = normalizeGstin(raw);

  if (!normalized) {
    return {
      valid: false,
      normalized,
      error: "GSTIN is required for Business Owner registration.",
    };
  }

  if (normalized.length !== 15) {
    return {
      valid: false,
      normalized,
      error: "GSTIN must be exactly 15 characters (e.g., 27AAACT2727Q1ZW).",
    };
  }

  if (!/^(0[1-9]|[12][0-9]|3[0-8]|97|99)/.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: "GSTIN must start with a valid 2-digit Indian state/UT code (01-38, 97, or 99).",
    };
  }

  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]/.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: "Characters 3-12 of the GSTIN must match a valid 10-character PAN (e.g., AAACT2727Q).",
    };
  }

  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]/.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: "Character 13 of the GSTIN (entity code) must be 1-9 or A-Z.",
    };
  }

  if (normalized[13] !== "Z") {
    return {
      valid: false,
      normalized,
      error: "Character 14 of the GSTIN must be 'Z'.",
    };
  }

  if (!GSTIN_FORMAT_REGEX.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: "Character 15 of the GSTIN (check character) must be alphanumeric (0-9 or A-Z).",
    };
  }

  return { valid: true, normalized };
}
