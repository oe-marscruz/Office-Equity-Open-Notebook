use base64::engine::general_purpose::STANDARD;
use base64::Engine as _;
use sha2::{Digest, Sha256};

pub(super) const OBFUSCATION_PREFIX: &str = "obf:";
const OBFUSCATION_SALT: &str = "Office-Equity-Open-Notebook";

/// Strips a domain qualifier from an account name.
///
/// Windows APIs disagree about whether the account name is domain-qualified:
/// `GetUserNameW` reports `cruzmars` while Go's `user.Current()` reports
/// `UNIVERSITY\cruzmars`. The obfuscation key has to be identical across all
/// hosts, so the domain qualifier is removed everywhere.
pub(super) fn strip_user_domain(name: &str) -> String {
    name.rsplit(['\\', '/'])
        .next()
        .unwrap_or_default()
        .trim()
        .to_owned()
}

/// The current OS user name, or an empty string when it cannot be determined.
///
/// The environment is consulted first because every host can read it, whereas
/// the OS account APIs differ in what they return. The order is fixed so that
/// all hosts resolve the same value: `USERNAME`, then `USER`, then the OS
/// account API.
pub(super) fn current_username() -> String {
    for key in ["USERNAME", "USER"] {
        if let Ok(value) = std::env::var(key) {
            let stripped = strip_user_domain(&value);
            if !stripped.is_empty() {
                return stripped;
            }
        }
    }
    fallback_username()
}

/// The current machine name, or an empty string when it cannot be determined.
///
/// The order is fixed so that all hosts resolve the same value:
/// `COMPUTERNAME`, then `HOSTNAME`, then the OS API.
fn current_hostname() -> String {
    for key in ["COMPUTERNAME", "HOSTNAME"] {
        if let Ok(value) = std::env::var(key) {
            let trimmed = value.trim();
            if !trimmed.is_empty() {
                return trimmed.to_string();
            }
        }
    }
    fallback_hostname()
}

/// Best-effort user name from the OS account API.
fn fallback_username() -> String {
    use sysinfo::{System, SystemExt, UserExt};
    let mut system = System::new();
    system.refresh_users_list();
    for user in system.users() {
        let stripped = strip_user_domain(user.name());
        if !stripped.is_empty() {
            return stripped;
        }
    }
    String::new()
}

/// Best-effort machine name from the OS API.
fn fallback_hostname() -> String {
    use sysinfo::{System, SystemExt};
    let mut system = System::new();
    system.refresh_system();
    system
        .host_name()
        .map(|name| name.trim().to_string())
        .unwrap_or_default()
}

/// Derives the obfuscation key for the current account and machine.
fn derive_obfuscation_key() -> [u8; 32] {
    derive_obfuscation_key_from(&current_username(), &current_hostname())
}

/// Derives the obfuscation key for an explicit account and machine name.
///
/// Exposed so that the cross-language parity tests can check a fixed vector
/// instead of depending on the machine the tests happen to run on.
pub(super) fn derive_obfuscation_key_from(username: &str, hostname: &str) -> [u8; 32] {
    let joined = format!("{}|{}|{}", OBFUSCATION_SALT, username, hostname);
    Sha256::digest(joined.as_bytes()).into()
}

/// XOR-obfuscates data with the machine-bound key.
///
/// The transform is symmetric: applying it twice restores the original bytes.
pub(super) fn xor_obfuscate(data: &[u8], key: &[u8]) -> Vec<u8> {
    if key.is_empty() {
        return data.to_vec();
    }
    data.iter()
        .enumerate()
        .map(|(index, byte)| byte ^ key[index % key.len()])
        .collect()
}

/// Obfuscates a secret and encodes it for storage.
pub(super) fn encode_secret_with(secret: &str, key: &[u8]) -> String {
    let obfuscated = xor_obfuscate(secret.as_bytes(), key);
    format!("{}{}", OBFUSCATION_PREFIX, STANDARD.encode(obfuscated))
}

/// Obfuscates a secret with the machine-bound key and encodes it.
pub(super) fn encode_secret(secret: &str) -> String {
    encode_secret_with(secret, &derive_obfuscation_key())
}

pub(super) fn decode_checked(stored: &str) -> Result<String, String> {
    decode_secret_with(stored, derive_obfuscation_key)
}

pub(super) fn decode_secret_with(
    stored: &str,
    key: impl FnOnce() -> [u8; 32],
) -> Result<String, String> {
    let raw = stored.trim();
    let decoded = if let Some(encoded) = raw.strip_prefix(OBFUSCATION_PREFIX) {
        let bytes = STANDARD
            .decode(encoded)
            .map_err(|_| "Invalid encoded credential")?;
        String::from_utf8(xor_obfuscate(&bytes, &key()))
            .map_err(|_| "Invalid credential encoding")?
    } else {
        raw.to_string()
    };
    validate_secret_value(&decoded)?;
    Ok(decoded)
}

pub(super) fn validate_secret_value(value: &str) -> Result<(), String> {
    if value.is_empty() || value.chars().any(char::is_control) {
        return Err("Invalid credential value".into());
    }
    Ok(())
}
