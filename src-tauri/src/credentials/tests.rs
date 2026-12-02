use super::codec::{
    decode_secret_with, derive_obfuscation_key_from, encode_secret_with, strip_user_domain,
    xor_obfuscate, OBFUSCATION_PREFIX,
};
use super::storage::{
    check_restricted_to_current_user, is_restricted_acl_for_user, is_restricted_acl_listing,
    is_restricted_posix_mode,
};
use super::*;
use std::path::PathBuf;

/// The shared cross-language fixture. Kept in step with the JavaScript,
/// Go and C# hosts by `tests/contracts/credentials-cases.json`.
const CASES: &str = include_str!("../../../tests/contracts/credentials-cases.json");

/// Parses the shared fixture.
fn cases() -> serde_json::Value {
    serde_json::from_str(CASES).expect("fixture is valid JSON")
}

/// Maps an internal failure message onto the shared error-code vocabulary.
///
/// The Rust API carries operator-facing messages rather than codes, so the
/// contract is asserted through this table: it is the single place where a
/// message change has to be reconciled with the fixture.
fn error_code(message: &str) -> &'static str {
    match message {
        "Credential file permissions are too open" => "permissions-too-open",
        "Could not inspect datastore"
        | "The datastore exists but could not be reached to migrate its credentials"
        | "The datastore exists but could not be reached to complete its credential migration"
        | "The datastore exists but no database connection was supplied to migrate its credentials" => {
            "datastore-unreadable"
        }
        "The existing datastore does not accept the legacy credential; an operator must supply its current password"
        | "Credential rotation failed; the existing datastore is unchanged" => "migration-rejected",
        "Invalid database credential file"
        | "Existing datastore has no credential file; recovery is required" => {
            "invalid-secrets-file"
        }
        "Invalid encoded credential"
        | "Invalid credential encoding"
        | "Invalid credential value"
        | "Invalid encryption key"
        | "Database credentials have not been provisioned; recovery is required" => {
            "invalid-secret-value"
        }
        other => panic!("unmapped credential failure: {other}"),
    }
}

#[test]
fn strips_domain_qualifier() {
    assert_eq!(strip_user_domain("UNIVERSITY\\cruzmars"), "cruzmars");
    assert_eq!(strip_user_domain("DOMAIN/user"), "user");
    assert_eq!(strip_user_domain("plain"), "plain");
    assert_eq!(strip_user_domain(""), "");
    assert_eq!(strip_user_domain("   "), "");
}

#[test]
fn derivation_matches_shared_vectors() {
    let cases = cases();
    let vectors = cases["derivationVectors"]
        .as_array()
        .expect("derivation vectors");
    assert_eq!(
        vectors.len(),
        4,
        "every shared derivation vector is checked"
    );
    for vector in vectors {
        let username = vector["username"].as_str().expect("username");
        let hostname = vector["hostname"].as_str().expect("hostname");
        let hex = vector["keyHex"].as_str().expect("keyHex");
        let key = derive_obfuscation_key_from(username, hostname);
        let encoded: String = key.iter().map(|byte| format!("{:02x}", byte)).collect();
        assert_eq!(encoded, hex, "derivation vector for {username}|{hostname}");
    }
}

#[test]
fn obfuscation_matches_shared_vectors() {
    let cases = cases();
    let key = derive_obfuscation_key_from(
        cases["encodedSecretKeyUsername"]
            .as_str()
            .expect("username"),
        cases["encodedSecretKeyHostname"]
            .as_str()
            .expect("hostname"),
    );
    let expected = cases["encodedSecret"].as_str().expect("encodedSecret");
    let plaintext = cases["encodedSecretPlaintext"].as_str().expect("plaintext");
    assert_eq!(encode_secret_with(plaintext, &key), expected);
}

#[test]
fn obfuscation_round_trips() {
    let key = derive_obfuscation_key_from("testuser", "testhost");
    let encoded = encode_secret_with("s3cr3t-db-password", &key);
    assert_eq!(
        decode_secret_with(&encoded, || key).unwrap(),
        "s3cr3t-db-password"
    );
}

#[test]
fn legacy_plaintext_is_returned_unchanged() {
    let key = derive_obfuscation_key_from("testuser", "testhost");
    let plaintext = cases()["legacyPlaintextSecret"]
        .as_str()
        .expect("legacy plaintext")
        .to_string();
    assert_eq!(decode_secret_with(&plaintext, || key).unwrap(), plaintext);
}

#[test]
fn xor_is_symmetric() {
    let key = derive_obfuscation_key_from("testuser", "testhost");
    let data = b"the quick brown fox";
    let once = xor_obfuscate(data, &key);
    assert_ne!(once, data.to_vec());
    assert_eq!(xor_obfuscate(&once, &key), data.to_vec());
}

#[test]
fn acl_listings_are_classified_like_every_other_host() {
    let cases = cases();
    let samples = cases["aclSamples"].as_array().expect("acl samples");
    assert!(samples.len() >= 10, "every shared ACL sample is checked");
    for sample in samples {
        let id = sample["id"].as_str().expect("sample id");
        let expected = sample["restricted"].as_bool().expect("restricted");
        let actual = match sample["platform"].as_str().expect("platform") {
            "windows" => {
                let listing = sample["icaclsOutput"].as_str().expect("icaclsOutput");
                is_restricted_acl_listing(listing)
            }
            "posix" => {
                let mode = sample["mode"].as_u64().expect("mode") as u32;
                is_restricted_posix_mode(mode)
            }
            other => panic!("unknown ACL platform: {other}"),
        };
        assert_eq!(actual, expected, "ACL sample {id}");
    }
}

#[test]
fn acl_principal_is_verified() {
    // `icacls` renders the granted account domain-qualified, wrapped after the
    // path, so the principal has to be extracted and compared after stripping
    // the domain — exactly as the restriction command resolved it.
    let granted = "C:\\data\\secrets.json UNIVERSITY\\cruzmars:(F)\n";
    assert!(is_restricted_acl_for_user(granted, "cruzmars"));
    assert!(is_restricted_acl_for_user(granted, "UNIVERSITY\\cruzmars"));

    // A single full-control ACE for some other account is not owner-only.
    let stranger = "C:\\data\\secrets.json UNIVERSITY\\someone_else:(F)\n";
    assert!(!is_restricted_acl_for_user(stranger, "cruzmars"));

    // A raw SID cannot be compared against a name and fails closed.
    let sid = "C:\\data\\secrets.json *S-1-5-21-100:(F)\n";
    assert!(!is_restricted_acl_for_user(sid, "cruzmars"));

    // Case-insensitive account comparison, as Windows treats names.
    let upper = "C:\\data\\secrets.json UNIVERSITY\\CRUZMARS:(F)\n";
    assert!(is_restricted_acl_for_user(upper, "cruzmars"));
}

#[test]
fn credential_writes_publish_atomically() {
    let dir = tempdir("atomic");
    let file = dir.join(SECRETS_FILENAME);

    protected_write(&file, "first credential").expect("restricted write");

    // A failed publication (the destination already exists) leaves the
    // original file untouched and no temporary remains behind.
    let error = protected_write(&file, "replacement credential")
        .expect_err("a write over an existing credential must fail");
    assert_eq!(fs::read_to_string(&file).unwrap(), "first credential");
    let leftovers: Vec<_> = fs::read_dir(&dir)
        .unwrap()
        .filter_map(Result::ok)
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(leftovers, vec![SECRETS_FILENAME.to_string()], "{error}");

    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn fresh_install_generates_a_random_password() {
    let dir = tempdir("fresh");
    let credentials = resolve_database_credentials(&dir).unwrap();
    assert_eq!(credentials.user, DATABASE_USER);
    assert!(!credentials.migration_required);
    assert_eq!(credentials.source, CredentialSource::Generated);
    let password = credentials.password.expect("password");
    assert!(!password.is_empty());

    let secrets = fs::read_to_string(dir.join(SECRETS_FILENAME)).expect("secrets file");
    assert!(secrets.contains(OBFUSCATION_PREFIX));
    assert!(!secrets.contains(&password));
    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn existing_datastore_without_credentials_is_reported_unmigrated() {
    let dir = tempdir("legacy");
    seed_legacy_datastore(&dir);

    let credentials = resolve_database_credentials(&dir).expect("legacy state, not an error");
    assert_eq!(credentials.user, DATABASE_USER);
    assert_eq!(credentials.password, None);
    assert!(credentials.migration_required);
    assert_eq!(credentials.source, CredentialSource::LegacyUnmigrated);

    // The callers must not be able to turn the state into a usable
    // environment, and nothing may be written on the way through.
    assert!(build_credential_environment(&credentials).is_err());
    assert!(ensure_encryption_key(&dir).is_err());
    assert!(!dir.join(SECRETS_FILENAME).exists());
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn stored_password_survives_a_restart() {
    let dir = tempdir("restart");
    let first = resolve_database_credentials(&dir).unwrap();
    let second = resolve_database_credentials(&dir).unwrap();
    assert_eq!(first.password, second.password);
    assert_eq!(second.source, CredentialSource::Stored);
    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn corrupt_credentials_are_preserved_and_rejected() {
    let dir = tempdir("corrupt");
    let file = dir.join(SECRETS_FILENAME);
    write_restricted(&file, "{not json");
    assert!(resolve_database_credentials(&dir).is_err());
    assert_eq!(fs::read(&file).unwrap(), b"{not json");
    let key = dir.join(KEY_FILENAME);
    write_restricted(&key, "obf:%%%");
    assert!(ensure_encryption_key(&dir).is_err());
    assert_eq!(fs::read(&key).unwrap(), b"obf:%%%");
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn inaccessible_credential_path_fails_closed() {
    let dir = tempdir("unwritable");
    let path = dir.join("file");
    fs::write(&path, b"x").unwrap();
    assert!(resolve_database_credentials(&path).is_err());
    assert!(ensure_encryption_key(&path).is_err());
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn encryption_key_is_stable_and_obfuscated_at_rest() {
    let dir = tempdir("key");
    let first = ensure_encryption_key(&dir).unwrap();
    let second = ensure_encryption_key(&dir).unwrap();
    assert_eq!(first, second);
    assert_eq!(first.len(), ENCRYPTION_KEY_BYTES * 2);

    let stored = fs::read_to_string(dir.join(KEY_FILENAME)).expect("key file");
    assert!(stored.starts_with(OBFUSCATION_PREFIX));
    assert!(!stored.contains(&first));
    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn credential_environment_carries_the_password() {
    let environment = build_credential_environment(&DatabaseCredentials {
        user: DATABASE_USER.to_string(),
        password: Some("s3cr3t".to_string()),
        migration_required: false,
        source: CredentialSource::Generated,
    })
    .expect("environment");
    assert_eq!(environment.surreal_user, DATABASE_USER);
    assert_eq!(environment.surreal_password, "s3cr3t");
    assert_eq!(environment.surreal_pass, "s3cr3t");
}

#[test]
fn credential_environment_rejects_unusable_passwords() {
    for password in [String::new(), "bad\u{7}secret".to_string()] {
        let result = build_credential_environment(&DatabaseCredentials {
            user: DATABASE_USER.to_string(),
            password: Some(password),
            migration_required: false,
            source: CredentialSource::Stored,
        });
        assert!(
            result.is_err(),
            "a control character or empty value is unusable"
        );
    }
}

#[test]
fn every_shared_credential_state_matches_the_fixture() {
    let cases = cases();
    let states = cases["states"].as_array().expect("states");
    assert_eq!(states.len(), 10, "every shared credential state is checked");
    for state in states {
        let id = state["id"].as_str().expect("state id");
        let dir = tempdir(&format!("state-{}", id.replace('-', "_")));
        let secrets = dir.join(SECRETS_FILENAME);

        match state["datastore"].as_str().expect("datastore") {
            "present" => seed_legacy_datastore(&dir),
            "unreadable" => {
                // A *file* where the datastore directory belongs cannot be
                // descended into, which makes the inspection fail portably.
                fs::write(dir.join(DATABASE_DIRNAME), b"not a directory").unwrap();
            }
            "absent" => {}
            other => panic!("unknown datastore state: {other}"),
        }

        match state["secrets"].as_str().expect("secrets") {
            "valid" => write_restricted(
                &secrets,
                &secrets_document(&encode_secret("shared-fixture-secret")),
            ),
            "corrupt" => write_restricted(&secrets, "{not json"),
            "missing-field" => write_restricted(&secrets, "{\n  \"unrelated\": true\n}\n"),
            "undecodable" => write_restricted(&secrets, &secrets_document("obf:!!!!")),
            "empty" => write_restricted(&secrets, &secrets_document(&encode_secret(""))),
            "control-char" => write_restricted(
                &secrets,
                &secrets_document(&encode_secret("bad\u{7}secret")),
            ),
            "absent" => {}
            other => panic!("unknown secrets state: {other}"),
        }

        if state["acl"].as_str().expect("acl") == "open" {
            widen_acl(&secrets);
        }

        let before = fs::read(&secrets).ok();
        let result = resolve_database_credentials(&dir);

        if state["outcome"].as_str().expect("outcome") == "rejected" {
            let message = result.expect_err(&format!("{id}: expected a rejection"));
            assert_eq!(
                error_code(&message),
                state["errorCode"].as_str().expect("errorCode"),
                "{id}: {message}"
            );
        } else {
            let credentials = result.unwrap_or_else(|e| panic!("{id}: unexpected rejection: {e}"));
            assert_eq!(
                source_name(credentials.source),
                state["source"].as_str().expect("source"),
                "{id}: source"
            );
            assert_eq!(
                credentials.migration_required,
                state["migrationRequired"]
                    .as_bool()
                    .expect("migrationRequired"),
                "{id}: migrationRequired"
            );
            assert_eq!(
                credentials.password.is_some(),
                state["passwordAvailable"]
                    .as_bool()
                    .expect("passwordAvailable"),
                "{id}: password availability"
            );
            if let Some(password) = &credentials.password {
                assert!(!password.is_empty(), "{id}: password must not be empty");
            }
        }

        // No state ever rewrites the secrets file: an install must not lose
        // the only copy of a password the datastore still accepts.
        let writes = state["writesSecretsFile"]
            .as_bool()
            .expect("writesSecretsFile");
        if let Some(before) = before {
            if !writes {
                assert_eq!(
                    fs::read(&secrets).ok(),
                    Some(before),
                    "{id}: secrets file was rewritten"
                );
            }
        } else {
            assert_eq!(
                secrets.exists(),
                writes,
                "{id}: secrets file appeared unexpectedly"
            );
        }

        fs::remove_dir_all(&dir).ok();
    }
}

/// The shared source vocabulary, so a fixture mismatch is a compile error.
fn source_name(source: CredentialSource) -> &'static str {
    match source {
        CredentialSource::LegacyUnmigrated => "legacy-unmigrated",
        CredentialSource::Stored => "stored",
        CredentialSource::Generated => "generated",
        CredentialSource::Migrated => "migrated",
    }
}

/// Renders a secrets file in the shared on-disk shape.
fn secrets_document(value: &str) -> String {
    format!("{{\n  \"surrealPassword\": \"{}\"\n}}\n", value)
}

/// Creates the datastore directory a pre-existing install would have.
fn seed_legacy_datastore(dir: &Path) {
    let db = dir.join(DATABASE_DIRNAME).join(DATABASE_FILENAME);
    fs::create_dir_all(&db).unwrap();
    fs::write(db.join("CURRENT"), b"x").unwrap();
}

/// Writes a secrets file with owner-only permissions.
fn write_restricted(file: &Path, contents: &str) {
    if file.exists() {
        fs::remove_file(file).unwrap();
    }
    protected_write(file, contents).expect("restricted write");
}

/// Makes a file readable by every local account, so the restriction check
/// has something real to reject.
fn widen_acl(file: &Path) {
    #[cfg(windows)]
    {
        let status = std::process::Command::new("icacls")
            .arg(file)
            .arg("/grant")
            // `*S-1-1-0` is Everyone by well-known SID, in a form that does
            // not depend on the machine's locale.
            .arg("*S-1-1-0:(R)")
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .expect("icacls");
        assert!(status.success(), "could not widen the ACL");
    }
    #[cfg(not(windows))]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(file, fs::Permissions::from_mode(0o644)).unwrap();
    }
    assert!(
        !check_restricted_to_current_user(file),
        "the ACL was not actually widened"
    );
}

/// Creates a unique temporary directory for a test.
fn tempdir(label: &str) -> PathBuf {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let dir = std::env::temp_dir().join(format!(
        "oen-credentials-{label}-{}-{}",
        std::process::id(),
        nanos
    ));
    fs::create_dir_all(&dir).expect("temp dir");
    dir
}
