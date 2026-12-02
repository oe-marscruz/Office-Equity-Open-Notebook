//! Shared on-disk secret storage for the Rust/Tauri host.
//!
//! This is the Rust mirror of `scripts/lib/credentials.js`, which is the
//! canonical implementation of the format. The Electron, Go/Wails and
//! C#/WinUI hosts implement the same on-disk layout, so a user data directory
//! can be moved between hosts without losing the database credentials or the
//! provider-API-key encryption key.
//!
//! # Security model
//!
//! A fixed `root`/`root` credential on a loopback-bound service is not a
//! defense: any other process or account on the machine can reach the local
//! port and read the whole notebook database. Each install therefore gets its
//! own randomly generated database password.
//!
//! Secrets are stored obfuscated (XOR with a machine-and-user-bound
//! derivation) rather than in plaintext, and the files are restricted to the
//! current OS user via ACLs. This is deliberately not presented as equivalent
//! to a hardware-backed key store; it raises the bar against casual reads by
//! other processes. It does not defend against an attacker who already runs
//! as the current user.
//!
//! # Legacy installs
//!
//! Existing datastores with missing credentials require explicit recovery.
//! Startup never assumes a legacy password or replaces a damaged secret: a
//! datastore without a `secrets.json` is reported as
//! [`CredentialSource::LegacyUnmigrated`] with no password, so the caller has
//! to run the migration instead of quietly connecting as `root`.
//!
//! The migration itself is owned by `scripts/lib/credential-migration.js`, which
//! probes the datastore with the historical password once, rotates it, and only
//! then persists it. This host deliberately carries no copy of that probe
//! password: a second copy would be a second thing to forget to remove.
//!
//! Obfuscation does not authenticate stored values, so some corruption cannot
//! be detected without changing the shared on-disk format.
//!
//! # Cross-language on-disk contract
//!
//! These details are byte-for-byte identical in the JavaScript, Go and C#
//! hosts and must not drift:
//!
//! * Obfuscation key: `SHA-256("Office-Equity-Open-Notebook|<username>|<hostname>")`
//!   over the UTF-8 joined string, with the domain qualifier stripped from
//!   the user name.
//! * Obfuscated value: `obf:` followed by standard base64 of
//!   `XOR(utf8(secret), key)`.
//! * `encryption-key.txt`: the obfuscated 32-byte key, hex encoded.
//! * `secrets.json`: `{"surrealPassword": "<value>"}`, two-space indent and
//!   a trailing newline.
//! * Legacy values without the `obf:` prefix are plaintext and are returned
//!   unchanged.

mod codec;
mod storage;
#[cfg(test)]
mod tests;

use std::fs;
use std::path::Path;

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine as _;

use self::codec::{decode_checked, encode_secret, validate_secret_value};
use self::storage::{protected_read, protected_write};

/// File holding the obfuscated provider-API-key encryption key.
pub const KEY_FILENAME: &str = "encryption-key.txt";
/// File holding the obfuscated SurrealDB root password.
pub const SECRETS_FILENAME: &str = "secrets.json";
/// The SurrealDB root username. Fixed, because it is not itself a secret.
pub const DATABASE_USER: &str = "root";

/// Directory and file names of the SurrealDB datastore, relative to the data dir.
pub const DATABASE_DIRNAME: &str = "surrealdb";
pub const DATABASE_FILENAME: &str = "mydatabase.db";

/// Length in bytes of the generated encryption key.
pub const ENCRYPTION_KEY_BYTES: usize = 32;
/// Length in bytes of the generated database password.
pub const DATABASE_PASSWORD_BYTES: usize = 24;

/// Where the resolved database password came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CredentialSource {
    /// A datastore exists but `secrets.json` does not: the install predates
    /// per-install credentials and needs an explicit migration.
    LegacyUnmigrated,
    /// The password was read back from an existing secret store.
    Stored,
    /// The password was generated on this run.
    Generated,
    /// The password was provisioned by rotating a legacy datastore to a
    /// per-install credential.
    ///
    /// This describes the migration that produced the password, not the state of
    /// a later launch: once the password is persisted, later resolutions report
    /// [`CredentialSource::Stored`].
    Migrated,
}

/// The SurrealDB credentials to start the database with.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DatabaseCredentials {
    /// The SurrealDB user name.
    pub user: String,
    /// The SurrealDB password, absent until the install has been migrated.
    pub password: Option<String>,
    /// True when the install still needs credential migration.
    pub migration_required: bool,
    /// Where the password came from.
    pub source: CredentialSource,
}

/// The environment variables that carry database credentials to the
/// SurrealDB server and the Python backend.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CredentialEnvironment {
    /// `SURREAL_USER`, read by both SurrealDB and the upstream backend.
    pub surreal_user: String,
    /// `SURREAL_PASSWORD`, read by the upstream backend.
    pub surreal_password: String,
    /// `SURREAL_PASS`, read by the SurrealDB CLI.
    pub surreal_pass: String,
}

impl CredentialEnvironment {
    /// Renders the environment as `(name, value)` pairs.
    pub fn as_pairs(&self) -> [(&'static str, &str); 3] {
        [
            ("SURREAL_USER", self.surreal_user.as_str()),
            ("SURREAL_PASSWORD", self.surreal_password.as_str()),
            ("SURREAL_PASS", self.surreal_pass.as_str()),
        ]
    }
}

/// Returns whether a datastore exists, failing closed on inspection errors.
///
/// Both the datastore file and its directory have to be inspected: a directory
/// that exists but cannot be listed hides a legacy datastore just as
/// effectively as an unreadable file does, and reporting "fresh install" for an
/// unreadable datastore would overwrite the credentials of an install that
/// still works.
pub fn has_existing_datastore(data_dir: &Path) -> Result<bool, String> {
    let dir = data_dir.join(DATABASE_DIRNAME);
    let file = dir.join(DATABASE_FILENAME);
    match fs::metadata(&file) {
        Ok(metadata) if metadata.is_dir() => {
            let mut entries = fs::read_dir(&file).map_err(|_| "Could not inspect datastore")?;
            match entries.next() {
                Some(Ok(_)) => Ok(true),
                Some(Err(_)) => Err("Could not inspect datastore".into()),
                None => Ok(false),
            }
        }
        Ok(metadata) => Ok(metadata.len() > 0),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => match fs::read_dir(&dir) {
            Ok(_) => Ok(false),
            Err(dir_error) if dir_error.kind() == std::io::ErrorKind::NotFound => Ok(false),
            Err(_) => Err("Could not inspect datastore".into()),
        },
        Err(_) => Err("Could not inspect datastore".into()),
    }
}

fn random_password() -> Result<String, String> {
    let mut bytes = [0u8; DATABASE_PASSWORD_BYTES];
    getrandom::getrandom(&mut bytes).map_err(|_| "Secure random generator failed")?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

pub fn resolve_database_credentials(data_dir: &Path) -> Result<DatabaseCredentials, String> {
    let file = data_dir.join(SECRETS_FILENAME);
    let (password, source) = if let Some(contents) = protected_read(&file)? {
        let parsed: serde_json::Value =
            serde_json::from_str(&contents).map_err(|_| "Invalid database credential file")?;
        let stored = parsed
            .get("surrealPassword")
            .and_then(serde_json::Value::as_str)
            .ok_or("Invalid database credential file")?;
        (Some(decode_checked(stored)?), CredentialSource::Stored)
    } else if has_existing_datastore(data_dir)? {
        (None, CredentialSource::LegacyUnmigrated)
    } else {
        let password = random_password()?;
        let contents = serde_json::to_string_pretty(&serde_json::json!({
            "surrealPassword": encode_secret(&password),
        }))
        .map_err(|_| "Could not serialize database credential")?
            + "\n";
        protected_write(&file, &contents)?;
        (Some(password), CredentialSource::Generated)
    };
    Ok(DatabaseCredentials {
        user: DATABASE_USER.to_string(),
        password,
        migration_required: source == CredentialSource::LegacyUnmigrated,
        source,
    })
}

pub fn ensure_encryption_key(data_dir: &Path) -> Result<String, String> {
    let file = data_dir.join(KEY_FILENAME);
    if let Some(contents) = protected_read(&file)? {
        let key = decode_checked(&contents)?;
        if key.len() != ENCRYPTION_KEY_BYTES * 2 || !key.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err("Invalid encryption key".into());
        }
        return Ok(key);
    }
    if has_existing_datastore(data_dir)? {
        return Err("Existing datastore has no encryption key; recovery is required".into());
    }
    let mut bytes = [0u8; ENCRYPTION_KEY_BYTES];
    getrandom::getrandom(&mut bytes).map_err(|_| "Secure random generator failed")?;
    let key: String = bytes.iter().map(|byte| format!("{:02x}", byte)).collect();
    protected_write(&file, &encode_secret(&key))?;
    Ok(key)
}

/// Builds the environment variables that carry the database credentials to the
/// SurrealDB server and the Python backend.
///
/// SurrealDB's own CLI reads `SURREAL_USER` and `SURREAL_PASS`. The upstream
/// backend reads `SURREAL_USER` and `SURREAL_PASSWORD`, falling back to
/// `SURREAL_PASS`. Both are therefore set to the same value.
///
/// The credentials are passed through the process environment rather than the
/// command line so they never appear in the process listing.
///
/// A `LegacyUnmigrated` install has no password yet, so this is fallible rather
/// than defaulting to a usable value: inheriting `root` here is what let every
/// host connect to a pre-existing datastore without anyone noticing.
pub fn build_credential_environment(
    credentials: &DatabaseCredentials,
) -> Result<CredentialEnvironment, String> {
    let password = credentials
        .password
        .as_deref()
        .ok_or("Database credentials have not been provisioned; recovery is required")?;
    validate_secret_value(password)?;
    Ok(CredentialEnvironment {
        surreal_user: credentials.user.clone(),
        surreal_password: password.to_string(),
        surreal_pass: password.to_string(),
    })
}
