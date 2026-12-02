'use strict';

/**
 * @param {string} targetUrl
 * @param {string} frontendUrl
 * @returns {import('../../src/types/http').NavigationDecision}
 */
function evaluateNavigationPolicy(targetUrl, frontendUrl = 'http://127.0.0.1:8502') {
  const normalized = typeof targetUrl === 'string' ? targetUrl.trim() : '';
  if (!normalized) return { action: 'deny', targetUrl: normalized, reason: 'Target URL is missing or non-string' };
  try {
    const target = new URL(normalized);
    if (target.protocol === 'http:' || target.protocol === 'https:') {
      if (!target.username && !target.password && target.origin === new URL(frontendUrl).origin) {
        return { action: 'allow', targetUrl: normalized, reason: 'Internal navigation within frontend application' };
      }
      return { action: 'external', targetUrl: normalized, reason: 'External HTTP(S) link delegated to OS browser' };
    }
  } catch {
    // Invalid URLs cannot be navigated or delegated.
  }
  return { action: 'deny', targetUrl: normalized, reason: 'Unsupported or untrusted protocol' };
}

module.exports = { evaluateNavigationPolicy };
