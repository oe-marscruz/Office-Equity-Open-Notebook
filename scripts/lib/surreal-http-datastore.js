'use strict';

const http = require('http');
const { DATABASE_USER } = require('./credentials');

/** Outcome identifiers returned by `probe`. */
const PROBE_AUTHENTICATED = 'authenticated';
const PROBE_REJECTED = 'rejected';
const PROBE_UNREACHABLE = 'unreachable';

/** The loopback host SurrealDB is bound to. */
const DEFAULT_SURREAL_HOST = '127.0.0.1';

/**
 * Issues one SQL statement against a running SurrealDB over its HTTP endpoint.
 *
 * Authentication is passed as an explicit `Authorization: Basic` header rather
 * than through a flag or the URL: SurrealDB's CLI has no non-interactive
 * password option that keeps the secret out of the process listing, and the
 * header is what its HTTP interface expects.
 *
 * @param {{ host?: string, port: number, username: string, password: string, namespace?: string, database?: string }} options
 * @param {string} statement
 * @param {number} [timeoutMs]
 * @returns {Promise<{ statusCode: number, body: string }>}
 */
function postSurrealSql(options, statement, timeoutMs = 15000) {
  const host = options.host || DEFAULT_SURREAL_HOST;
  // SurrealDB 2.x picks the /sql dialect from the media types: text/plain is the
  // raw-SQL dialect, while application/json is the structured-query dialect that
  // silently echoes an unknown statement back with status OK instead of running
  // it. Accept must also be exactly application/json; the default `*/*` is
  // refused with 415.
  const body = Buffer.from(statement, 'utf8');
  const headers = {
    'Content-Type': 'text/plain',
    Accept: 'application/json',
    'Content-Length': body.length,
    Authorization: `Basic ${Buffer.from(`${options.username}:${options.password}`, 'utf8').toString('base64')}`,
  };
  if (options.namespace) headers['surreal-ns'] = options.namespace;
  if (options.database) headers['surreal-db'] = options.database;

  return new Promise((resolve, reject) => {
    const request = http.request(
      { host, port: options.port, path: '/sql', method: 'POST', headers, timeout: timeoutMs },
      (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () =>
          resolve({ statusCode: response.statusCode || 0, body: Buffer.concat(chunks).toString('utf8') })
        );
      }
    );
    request.on('timeout', () => request.destroy(new Error('surreal request timed out')));
    request.on('error', reject);
    request.end(body);
  });
}

/**
 * Adapts a running SurrealDB to the probe/rotate interface the migration needs.
 *
 * The two outcomes the migration hinges on are kept strictly apart: a 401 or
 * 403 is a *rejected* credential, while a connection failure is *unreachable*.
 * Treating a stopped database as a wrong password would send an operator
 * looking for a credential problem that does not exist.
 *
 * @param {{ port: number, host?: string, namespace?: string, database?: string, username?: string }} options
 */
function createSurrealHttpDatastore(options) {
  if (!options || !Number.isInteger(options.port)) {
    throw new TypeError('createSurrealHttpDatastore requires an integer port');
  }
  const username = options.username || DATABASE_USER;

  return {
    async probe(password) {
      try {
        const { statusCode } = await postSurrealSql({ ...options, username, password }, 'INFO FOR ROOT;');
        if (statusCode === 401 || statusCode === 403) return PROBE_REJECTED;
        if (statusCode >= 200 && statusCode < 300) return PROBE_AUTHENTICATED;
        // Any other status means the credential question was never answered.
        // Reporting it as a rejection would send an operator hunting for a
        // working password over what is really a protocol or server fault.
        return PROBE_UNREACHABLE;
      } catch (_) {
        return PROBE_UNREACHABLE;
      }
    },

    async rotate(currentPassword, newPassword) {
      // SurrealDB has no parameter binding over the raw SQL endpoint, so the
      // password is escaped defensively even though it is generated base64url.
      const escaped = newPassword.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
      const { statusCode, body } = await postSurrealSql(
        { ...options, username, password: currentPassword },
        `DEFINE USER OVERWRITE ${username} ON ROOT PASSWORD '${escaped}' ROLES OWNER;`
      );
      if (statusCode < 200 || statusCode >= 300) {
        throw new Error(`credential rotation was refused with HTTP ${statusCode}`);
      }
      const parsed = JSON.parse(body);
      const failed = Array.isArray(parsed) && parsed.some((entry) => entry && entry.status && entry.status !== 'OK');
      if (failed) throw new Error('credential rotation statement did not report OK');
    },
  };
}

module.exports = { createSurrealHttpDatastore, PROBE_AUTHENTICATED, PROBE_REJECTED, PROBE_UNREACHABLE };
