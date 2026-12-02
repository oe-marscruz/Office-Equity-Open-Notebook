/**
 * Checks the common report fields for the reference and API proxy compatibility harnesses.
 */
export function validateCompatibilityReport(data: unknown): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (typeof data !== 'object' || data === null) {
    return { valid: false, errors: ['Result must be a non-null object'] };
  }
  const obj = data as Record<string, unknown>;

  if (typeof obj['implementation'] !== 'string' || !obj['implementation']) {
    errors.push('Missing or invalid implementation field');
  }
  if (typeof obj['suite'] !== 'string' || !obj['suite']) {
    errors.push('Missing or invalid suite field');
  }
  const { details, passed, failed, total } = obj;
  if (!Array.isArray(details)) {
    errors.push('details must be an array');
  } else if (!details.every(detail => detail && typeof detail.passed === 'boolean')) {
    errors.push('Each detail must specify a boolean outcome');
  } else {
    const passedCount = details.filter(detail => detail.passed).length;
    if (passed !== passedCount || failed !== details.length - passedCount || total !== details.length) {
      errors.push('Counts must match the recorded outcomes');
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}
