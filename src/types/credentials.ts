/**
 * Where a resolved database password came from.
 *
 * - `legacy-unmigrated`: a datastore exists but `secrets.json` does not, so
 *   the install predates per-install credentials. No password is returned:
 *   the host has to run the migration instead of quietly connecting as `root`.
 * - `stored`: the password was read back from `secrets.json`.
 * - `generated`: a new random password was created for this install.
 * - `migrated`: this process is the one that just rotated a legacy install
 *   onto a provisioned password. Provenance, not state: the next launch reads
 *   the same password back and reports `stored`.
 */
export type DatabaseCredentialSource =
  | 'legacy-unmigrated'
  | 'stored'
  | 'generated'
  | 'migrated';

/**
 * Stable failure codes for the credential store.
 *
 * Launchers render host-appropriate guidance from these instead of matching on
 * message text, and every host's test suite asserts the same values.
 */
export type DatabaseCredentialErrorCode =
  | 'invalid-secrets-file'
  | 'invalid-secret-value'
  | 'permissions-too-open'
  | 'datastore-unreadable'
  | 'migration-rejected';

export interface DatabaseCredentials {
  /** The SurrealDB root user name. Fixed, because it is not a secret. */
  user: string;
  /**
   * The SurrealDB root password, or null when the install has not been
   * migrated yet. Callers must handle the null case explicitly.
   */
  password: string | null;
  /** True when the install still needs credential migration. */
  migrationRequired: boolean;
  /** Provenance of the resolved password. */
  source: DatabaseCredentialSource;
}

/**
 * The environment variables that carry database credentials to the SurrealDB
 * server and the Python backend.
 *
 * SurrealDB's CLI reads `SURREAL_USER` and `SURREAL_PASS`; the upstream
 * backend reads `SURREAL_USER` and `SURREAL_PASSWORD` and falls back to
 * `SURREAL_PASS`. Both spellings are therefore populated with the same value.
 *
 * The credentials travel through the process environment rather than the
 * command line so they never appear in a process listing.
 */
export interface CredentialEnvironment {
  SURREAL_USER: string;
  SURREAL_PASSWORD: string;
  SURREAL_PASS: string;
}

/** The on-disk artifacts that hold the install's secrets. */
export interface CredentialStoreLayout {
  /** Directory holding the install's user data. */
  dataDir: string;
  /** Path of the obfuscated provider-API-key encryption key. */
  encryptionKeyFile: string;
  /** Path of the obfuscated SurrealDB root password store. */
  secretsFile: string;
}

/** The outcome of a secret-storage operation. */
export interface CredentialStoreResult {
  /** The resolved value. */
  value: string;
  /** True when the value already existed on disk and was reused. */
  persisted: boolean;
  /** True when the stored bytes do not contain the secret in plaintext. */
  obfuscatedAtRest: boolean;
  /** True when the file is provably readable only by the current user. */
  aclRestricted: boolean;
}
