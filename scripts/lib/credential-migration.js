'use strict';

/**
 * lib/credential-migration.js — one-time migration of a legacy datastore.
 *
 * `credentials.js` classifies an install but never talks to the network. This
 * module performs the part that has to: an install whose datastore predates
 * per-install credentials is probed once with the historical credential, and
 * if that authenticates, the password is rotated to a freshly provisioned one.
 *
 * Ordering is the entire point (see ADR 002). The new password is written to a
 * recovery file *before* the rotation commits, because a crash between the
 * rotation and persisting the password would otherwise leave a datastore whose
 * password exists only in a destroyed variable — an unrecoverable lockout.
 *
 *   .migration-pending  obf:<base64>   provisioned password, rotation in flight
 *   secrets.json        {"surrealPassword": "obf:<base64>"}
 *
 * The datastore is reached through a small adapter so every host supplies its
 * own HTTP client while sharing this sequence exactly:
 *
 *   { probe(password) => 'authenticated' | 'rejected' | 'unreachable',
 *     rotate(currentPassword, newPassword) => Promise<void> }
 *
 * `probe` must distinguish a rejected credential (HTTP 401/403) from an
 * unreachable datastore (connection refused, timeout). Conflating them would
 * turn a stopped service into a "wrong password" verdict.
 */

const fs = require('fs');
const path = require('path');

const {
  CredentialError,
  CREDENTIAL_ERROR_DATASTORE_UNREADABLE,
  CREDENTIAL_ERROR_INVALID_SECRETS_FILE,
  CREDENTIAL_ERROR_MIGRATION_REJECTED,
  CREDENTIAL_SOURCE_MIGRATED,
  CREDENTIAL_SOURCE_STORED,
  DATABASE_USER,
  SECRETS_FILENAME,
  decodeSecretChecked,
  encodeSecret,
  generateDatabasePassword,
  resolveDatabaseCredentials,
  readProtectedSecretFile,
  writeDatabasePassword,
  writeSecretFile,
} = require('./credentials');
const {
  createSurrealHttpDatastore,
  PROBE_AUTHENTICATED,
  PROBE_REJECTED,
  PROBE_UNREACHABLE,
} = require('./surreal-http-datastore');

/** Recovery file holding a provisioned password whose rotation may be in flight. */
const MIGRATION_PENDING_FILENAME = '.migration-pending';

/**
 * The password every build before per-install credentials used.
 *
 * This is an *authentication probe*, never a provisioned credential: it is
 * offered to an existing datastore exactly once to establish whether that
 * datastore is a legacy one, and it is never returned by any resolver. Once a
 * datastore has been migrated this value no longer authenticates, so deleting
 * `secrets.json` afterwards cannot re-enter a migrated install.
 */
const LEGACY_PROBE_PASSWORD = 'root';

/**
 * Reads a provisioned-but-uncommitted password from the recovery file.
 *
 * A decode failure leaves the file in place and provides no candidate password.
 *
 * @param {string} pendingFile
 * @returns {string | null}
 */
function readPendingPassword(pendingFile) {
  const contents = readProtectedSecretFile(pendingFile);
  if (contents === null) return null;
  try {
    return decodeSecretChecked(contents);
  } catch (_) {
    return null;
  }
}

/**
 * Discards the recovery file. Absence is success: the caller only ever wants
 * the file gone.
 *
 * @param {string} pendingFile
 */
function clearPendingPassword(pendingFile) {
  try {
    fs.unlinkSync(pendingFile);
  } catch (error) {
    if (!error || error.code !== 'ENOENT') {
      throw new CredentialError(
        'Could not remove the pending credential file',
        CREDENTIAL_ERROR_INVALID_SECRETS_FILE,
        pendingFile
      );
    }
  }
}

function finishMigration(secretsFile, pendingFile, password, recovered) {
  writeDatabasePassword(secretsFile, password);
  clearPendingPassword(pendingFile);
  return { user: DATABASE_USER, password, migrationRequired: false, source: CREDENTIAL_SOURCE_MIGRATED, recovered };
}

/**
 * Migrates a datastore that has no credential file to a provisioned password.
 *
 * Idempotent and crash-safe: every restart re-derives what remains to be done
 * from what is on disk, so a crash between any two steps is recoverable.
 *
 * @param {string} dataDir Directory holding the app's user data.
 * @param {{ probe: (password: string) => Promise<string>, rotate: (currentPassword: string, newPassword: string) => Promise<void> }} datastore
 * @returns {Promise<{ user: string, password: string, migrationRequired: boolean, source: string, recovered: boolean }>}
 */
async function migrateLegacyDatastore(dataDir, datastore) {
  if (!datastore || typeof datastore.probe !== 'function' || typeof datastore.rotate !== 'function') {
    throw new TypeError('migrateLegacyDatastore requires a datastore adapter with probe and rotate');
  }

  const secretsFile = path.join(dataDir, SECRETS_FILENAME);
  const pendingFile = path.join(dataDir, MIGRATION_PENDING_FILENAME);

  // A valid secrets file is authoritative. Reaching here with one present means
  // the caller re-ran migration after it already succeeded; the recovery file is
  // stale by definition and carries nothing still needed.
  if (fs.existsSync(secretsFile)) {
    const resolved = resolveDatabaseCredentials(dataDir);
    if (resolved.source === CREDENTIAL_SOURCE_STORED) clearPendingPassword(pendingFile);
    return { ...resolved, recovered: false };
  }

  const pending = readPendingPassword(pendingFile);
  if (pending !== null) {
    // A previous run provisioned `pending`. Did its rotation commit?
    const pendingState = await datastore.probe(pending);
    if (pendingState === PROBE_UNREACHABLE) {
      throw new CredentialError(
        'The datastore exists but could not be reached to complete its credential migration',
        CREDENTIAL_ERROR_DATASTORE_UNREADABLE,
        dataDir
      );
    }
    if (pendingState === PROBE_AUTHENTICATED) {
      return finishMigration(secretsFile, pendingFile, pending, true);
    }
    // A rejected pending password does not establish the current credential.
    // Keep the recovery file until the legacy password is proven to work.
  }

  const legacyState = await datastore.probe(LEGACY_PROBE_PASSWORD);
  if (legacyState === PROBE_UNREACHABLE) {
    throw new CredentialError(
      'The datastore exists but could not be reached to migrate its credentials',
      CREDENTIAL_ERROR_DATASTORE_UNREADABLE,
      dataDir
    );
  }
  if (legacyState !== PROBE_AUTHENTICATED) {
    throw new CredentialError(
      'The existing datastore does not accept the legacy credential; an operator must supply its current password',
      CREDENTIAL_ERROR_MIGRATION_REJECTED,
      secretsFile
    );
  }

  if (pending !== null) clearPendingPassword(pendingFile);

  const provisioned = generateDatabasePassword();

  // Step 2: persist before rotating. This is the window that covers a crash
  // between the rotation committing and `secrets.json` being written.
  writeSecretFile(pendingFile, encodeSecret(provisioned));

  try {
    await datastore.rotate(LEGACY_PROBE_PASSWORD, provisioned);
  } catch (_) {
    // A lost response may still mean the rotation committed; probe either way.
  }

  let after = PROBE_UNREACHABLE;
  try {
    after = await datastore.probe(provisioned);
  } catch (_) {}
  if (after === PROBE_UNREACHABLE) {
    // The pending file may be the only copy of a committed password.
    throw new CredentialError(
      'The datastore could not be reached to confirm its credential migration',
      CREDENTIAL_ERROR_DATASTORE_UNREADABLE,
      dataDir
    );
  }
  if (after !== PROBE_AUTHENTICATED) {
    let legacyAfter = PROBE_UNREACHABLE;
    try {
      legacyAfter = await datastore.probe(LEGACY_PROBE_PASSWORD);
    } catch (_) {}
    if (legacyAfter === PROBE_AUTHENTICATED) clearPendingPassword(pendingFile);
    if (legacyAfter === PROBE_UNREACHABLE) {
      throw new CredentialError(
        'The datastore could not be reached to confirm its credential migration',
        CREDENTIAL_ERROR_DATASTORE_UNREADABLE,
        dataDir
      );
    }
    throw new CredentialError(
      'Credential rotation could not be confirmed',
      CREDENTIAL_ERROR_MIGRATION_REJECTED,
      secretsFile
    );
  }

  return finishMigration(secretsFile, pendingFile, provisioned, false);
}

/**
 * Resolves credentials, migrating a legacy datastore when one is found.
 *
 * This is the launcher entry point: the pure classifier reports what the files
 * say, and the migration runs only for the one state that needs the network.
 *
 * @param {string} dataDir
 * @param {{ probe: Function, rotate: Function }} datastore
 * @returns {Promise<{ user: string, password: string, migrationRequired: boolean, source: string, recovered?: boolean }>}
 */
async function prepareDatabaseCredentials(dataDir, datastore) {
  const resolved = resolveDatabaseCredentials(dataDir);
  if (!resolved.migrationRequired) return { ...resolved, recovered: false };
  if (!datastore) {
    throw new CredentialError(
      'The datastore exists but no database connection was supplied to migrate its credentials',
      CREDENTIAL_ERROR_DATASTORE_UNREADABLE,
      dataDir
    );
  }
  return migrateLegacyDatastore(dataDir, datastore);
}

module.exports = {
  CREDENTIAL_SOURCE_STORED,
  LEGACY_PROBE_PASSWORD,
  MIGRATION_PENDING_FILENAME,
  PROBE_AUTHENTICATED,
  PROBE_REJECTED,
  PROBE_UNREACHABLE,
  clearPendingPassword,
  createSurrealHttpDatastore,
  migrateLegacyDatastore,
  prepareDatabaseCredentials,
  readPendingPassword,
};
