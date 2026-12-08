const GSTIN_FORMAT_REGEX =
  /^(0[1-9]|[12][0-9]|3[0-8]|97|99)[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

const GSTIN_CHARSET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/**
 * Normalizes a raw GSTIN string by trimming, removing internal whitespace, and uppercasing.
 * @param {unknown} raw
 * @returns {string}
 */
function normalizeGstin(raw) {
  if (typeof raw !== "string") {
    return "";
  }
  return raw.trim().replace(/\s+/g, "").toUpperCase();
}

/**
 * Validates Indian GSTIN structural format without enforcing the check digit.
 * @param {unknown} raw
 * @returns {{ valid: boolean, normalized: string, error?: string }}
 */
function validateGstinFormat(raw) {
  if (raw === null || raw === undefined || raw === "") {
    return {
      valid: false,
      normalized: "",
      error: "GSTIN is required",
    };
  }

  if (typeof raw !== "string") {
    return {
      valid: false,
      normalized: "",
      error: "GSTIN must be a string",
    };
  }

  const normalized = normalizeGstin(raw);
  if (!normalized) {
    return {
      valid: false,
      normalized: "",
      error: "GSTIN is required",
    };
  }

  if (normalized.length !== 15) {
    return {
      valid: false,
      normalized,
      error: "GSTIN must be exactly 15 characters",
    };
  }

  const stateCode = normalized.slice(0, 2);
  if (!/^(0[1-9]|[12][0-9]|3[0-8]|97|99)$/.test(stateCode)) {
    return {
      valid: false,
      normalized,
      error: "GSTIN must start with a valid state code (01-38, 97, or 99)",
    };
  }

  const panPart = normalized.slice(2, 12);
  if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(panPart)) {
    return {
      valid: false,
      normalized,
      error: "GSTIN characters 3-12 must match valid PAN format (5 letters, 4 digits, 1 letter)",
    };
  }

  if (!/^[1-9A-Z]$/.test(normalized[12])) {
    return {
      valid: false,
      normalized,
      error: "GSTIN 13th character (entity code) must be 1-9 or A-Z",
    };
  }

  if (normalized[13] !== "Z") {
    return {
      valid: false,
      normalized,
      error: "GSTIN 14th character must be Z",
    };
  }

  if (!/^[0-9A-Z]$/.test(normalized[14])) {
    return {
      valid: false,
      normalized,
      error: "GSTIN 15th character (check digit) must be alphanumeric (0-9 or A-Z)",
    };
  }

  if (!GSTIN_FORMAT_REGEX.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: "Invalid GSTIN format",
    };
  }

  return {
    valid: true,
    normalized,
  };
}

/**
 * Computes the GSTN Luhn mod 36 check digit for the first 14 characters of a GSTIN.
 * @param {unknown} gstin14
 * @returns {string|null}
 */
function computeGstinCheckDigit(gstin14) {
  const normalized = normalizeGstin(gstin14);
  if (!/^[0-9A-Z]{14}$/.test(normalized)) {
    return null;
  }

  let sum = 0;
  for (let i = 0; i < 14; i += 1) {
    const codePoint = GSTIN_CHARSET.indexOf(normalized[i]);
    const multiplier = i % 2 === 1 ? 2 : 1;
    const product = codePoint * multiplier;
    sum += Math.floor(product / 36) + (product % 36);
  }

  const checkIndex = (36 - (sum % 36)) % 36;
  return GSTIN_CHARSET[checkIndex];
}

/**
 * Verifies that a GSTIN passes both structural format validation and check-digit verification.
 * @param {unknown} raw
 * @returns {boolean}
 */
function verifyGstinCheckDigit(raw) {
  const { valid, normalized } = validateGstinFormat(raw);
  if (!valid) {
    return false;
  }

  const expectedCheckDigit = computeGstinCheckDigit(normalized.slice(0, 14));
  return expectedCheckDigit !== null && normalized[14] === expectedCheckDigit;
}

module.exports = {
  GSTIN_FORMAT_REGEX,
  normalizeGstin,
  validateGstinFormat,
  computeGstinCheckDigit,
  verifyGstinCheckDigit,
};
