const SEGMENT_PATTERN = /^[A-Za-z0-9_-]+$/;
const SEQ_PATTERN = /^\d{4}$/;
const REV_PATTERN = /^R([1-9]\d*)$/;

/**
 * Formats structured RFI identifier parts into canonical RFI number string.
 * Revision 0 produces `"PKG-1/GSB/0042"`; revision >= 1 produces `"PKG-1/GSB/0042/R1"`.
 *
 * @param {{ packageCode: string, layerName: string, seq: number, revision?: number }} params
 * @returns {string}
 * @throws {Error} When any component is missing or out of valid bounds.
 */
export function formatRfiNumber({ packageCode, layerName, seq, revision = 0 }) {
  if (typeof packageCode !== 'string' || !SEGMENT_PATTERN.test(packageCode)) {
    throw new Error(`Invalid packageCode "${packageCode}": must be alphanumeric/hyphen/underscore`);
  }
  if (typeof layerName !== 'string' || !SEGMENT_PATTERN.test(layerName)) {
    throw new Error(`Invalid layerName "${layerName}": must be alphanumeric/hyphen/underscore`);
  }
  if (!Number.isInteger(seq) || seq < 1 || seq > 9999) {
    throw new Error(`Invalid seq "${seq}": must be an integer between 1 and 9999`);
  }
  if (!Number.isInteger(revision) || revision < 0) {
    throw new Error(`Invalid revision "${revision}": must be a non-negative integer`);
  }

  const paddedSeq = String(seq).padStart(4, '0');
  const base = `${packageCode}/${layerName}/${paddedSeq}`;
  return revision === 0 ? base : `${base}/R${revision}`;
}

/**
 * Parses an RFI number string such as `"PKG-1/GSB/0042"` or `"PKG-1/GSB/0042/R1"`.
 *
 * @param {string} str
 * @returns {{ packageCode: string, layerName: string, seq: number, revision: number }}
 * @throws {Error} When the string does not match the canonical RFI number format.
 */
export function parseRfiNumber(str) {
  if (typeof str !== 'string' || str.length === 0) {
    throw new Error('Invalid RFI number: expected a non-empty string');
  }

  const parts = str.split('/');
  if (parts.length !== 3 && parts.length !== 4) {
    throw new Error(
      `Invalid RFI number "${str}": expected "PKG/LAYER/0001" or "PKG/LAYER/0001/R1"`
    );
  }

  const [packageCode, layerName, seqStr, revStr] = parts;

  if (!SEGMENT_PATTERN.test(packageCode)) {
    throw new Error(`Invalid RFI number "${str}": invalid package code "${packageCode}"`);
  }
  if (!SEGMENT_PATTERN.test(layerName)) {
    throw new Error(`Invalid RFI number "${str}": invalid layer name "${layerName}"`);
  }
  if (!SEQ_PATTERN.test(seqStr)) {
    throw new Error(`Invalid RFI number "${str}": sequence "${seqStr}" must be 4 digits`);
  }

  const seq = Number(seqStr);
  if (seq < 1) {
    throw new Error(`Invalid RFI number "${str}": sequence must be at least 0001`);
  }

  let revision = 0;
  if (parts.length === 4) {
    const revMatch = REV_PATTERN.exec(revStr);
    if (!revMatch) {
      throw new Error(
        `Invalid RFI number "${str}": revision segment "${revStr}" must be R1, R2, etc.`
      );
    }
    revision = Number(revMatch[1]);
  }

  return { packageCode, layerName, seq, revision };
}

/**
 * Returns the next revision RFI number (e.g. `"PKG-1/GSB/0042"` -> `"PKG-1/GSB/0042/R1"`).
 *
 * @param {string} str
 * @returns {string}
 * @throws {Error} When `str` is not a valid RFI number.
 */
export function nextRevisionNumber(str) {
  const parsed = parseRfiNumber(str);
  return formatRfiNumber({
    ...parsed,
    revision: parsed.revision + 1,
  });
}