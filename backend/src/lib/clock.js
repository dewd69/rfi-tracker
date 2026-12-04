/**
 * Central clock helper so routes never call `new Date()` directly
 * and a deterministic test clock can be injected later if needed.
 *
 * @returns {Date}
 */
export function now() {
  return new Date();
}