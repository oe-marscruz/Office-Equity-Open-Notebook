using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text.Json;

namespace OfficeEquityOpenNotebook
{
    /// <summary>
    /// Shared on-disk secret storage for the C#/WinUI host.
    ///
    /// This is the C# mirror of <c>scripts/lib/credentials.js</c>, which is the
    /// canonical implementation of the format. The Electron, Rust/Tauri and
    /// Go/Wails hosts implement the same on-disk layout, so a user data
    /// directory can be moved between hosts without losing the database
    /// credentials or the provider-API-key encryption key.
    ///
    /// Security model
    /// --------------
    /// A fixed root/root credential on a loopback-bound service is not a
    /// defense: any other process or account on the machine can reach the
    /// local port and read the whole notebook database. Each install therefore
    /// gets its own randomly generated database password.
    ///
    /// Secrets are stored obfuscated (XOR with a machine-and-user-bound
    /// derivation) rather than in plaintext, and the files are restricted to the
    /// current OS user via ACLs. This is deliberately not presented as
    /// equivalent to a hardware-backed key store; it raises the bar against
    /// casual reads by other processes. It does not defend against an attacker
    /// who already runs as the current user.
    ///
    /// Legacy installs
    /// ---------------
    /// SurrealDB applies the initial root credentials only when no root user
    /// exists yet. A datastore created by an older build already has a root
    /// user, so a newly generated password has no effect and the backend would
    /// be locked out of its own data. A datastore that has no secrets file is
    /// therefore reported as <see cref="CredentialSource.LegacyUnmigrated"/>
    /// with a null password, and every caller has to handle the migration
    /// explicitly. Handing back the legacy `root` password instead is what
    /// made the condition invisible.
    ///
    /// Cross-language on-disk contract
    /// -------------------------------
    /// These details are byte-for-byte identical in the JavaScript, Rust and Go
    /// hosts and must not drift:
    ///
    /// * Obfuscation key: SHA-256("Office-Equity-Open-Notebook|&lt;username&gt;|&lt;hostname&gt;")
    ///   over the UTF-8 joined string, with the domain qualifier stripped from
    ///   the user name.
    /// * Obfuscated value: "obf:" followed by standard base64 of
    ///   XOR(utf8(secret), key).
    /// * encryption-key.txt: the obfuscated 32-byte key, hex encoded.
    /// * secrets.json: {"surrealPassword": "&lt;value&gt;"}, two-space indent and a
    ///   trailing newline.
    /// * Legacy values without the "obf:" prefix are plaintext and are returned
    ///   unchanged.
    /// </summary>
    public static partial class Credentials
    {
        /// <summary>File holding the obfuscated provider-API-key encryption key.</summary>
        public const string KeyFilename = "encryption-key.txt";

        /// <summary>File holding the obfuscated SurrealDB root password.</summary>
        public const string SecretsFilename = "secrets.json";

        /// <summary>The SurrealDB root username. Fixed, because it is not itself a secret.</summary>
        public const string DatabaseUser = "root";

        /// <summary>Directory name of the SurrealDB datastore, relative to the data dir.</summary>
        public const string DatabaseDirname = "surrealdb";

        /// <summary>File name of the SurrealDB datastore, relative to the data dir.</summary>
        public const string DatabaseFilename = "mydatabase.db";

        /// <summary>Length in bytes of the generated encryption key.</summary>
        public const int EncryptionKeyBytes = 32;

        /// <summary>Length in bytes of the generated database password.</summary>
        public const int DatabasePasswordBytes = 24;

        private static readonly JsonSerializerOptions SecretsJsonOptions = new()
        {
            WriteIndented = true,
        };

        /// <summary>
        /// True when dataDir already holds a SurrealDB datastore from an
        /// earlier run.
        ///
        /// RocksDB stores its datastore in a directory, which reports a size of
        /// 0 on Windows, so both shapes have to be checked.
        ///
        /// The answer decides whether a missing secrets file is a fresh install
        /// or a legacy one, so an inspection error is reported rather than read
        /// as "no datastore": guessing there would overwrite a live
        /// installation's password.
        /// </summary>
        /// <exception cref="CredentialException">
        /// The datastore path exists but cannot be inspected.
        /// </exception>
        public static bool HasExistingDatastore(string dataDir)
        {
            string dbDir = Path.Combine(dataDir, DatabaseDirname);
            string file = Path.Combine(dbDir, DatabaseFilename);
            // A datastore path occupied by something other than a directory
            // cannot be inspected. Windows reports this shape as "not found"
            // all the way down, which would otherwise be indistinguishable from
            // a fresh install.
            if (File.Exists(dbDir))
            {
                throw new CredentialException("Could not inspect datastore", CredentialErrorCodes.DatastoreUnreadable, dbDir);
            }
            string inspectedPath = file;
            try
            {
                if (Directory.Exists(file))
                {
                    return Directory.EnumerateFileSystemEntries(file).Any();
                }
                if (File.Exists(file))
                {
                    return new FileInfo(file).Length > 0;
                }

                // A missing database is only conclusive if its parent can be inspected.
                inspectedPath = dbDir;
                if (Directory.Exists(dbDir))
                {
                    Directory.EnumerateFileSystemEntries(dbDir).Any();
                }
                return false;
            }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException)
            {
                throw new CredentialException("Could not inspect datastore", CredentialErrorCodes.DatastoreUnreadable, inspectedPath);
            }
        }

        /// <summary>
        /// Returns the persisted database password for dataDir, generating one
        /// on first use.
        ///
        /// A secrets file that cannot be parsed or decoded is reported and left
        /// untouched: it may still hold the only copy of the password the
        /// datastore accepts, and rewriting it would turn a recoverable problem
        /// into a lockout. The legacy-unmigrated case is signalled by
        /// <see cref="ResolveDatabaseCredentials"/>, not here.
        /// </summary>
        /// <exception cref="CredentialException">
        /// The stored credential cannot be trusted or no password can be
        /// generated.
        /// </exception>
        public static string EnsureDatabasePassword(string dataDir)
        {
            string secretsFile = Path.Combine(dataDir, SecretsFilename);
            string? contents = ReadProtectedSecretFile(secretsFile);
            if (contents != null)
            {
                string stored;
                try
                {
                    using JsonDocument document = JsonDocument.Parse(contents);
                    if (!document.RootElement.TryGetProperty("surrealPassword", out JsonElement value)
                        || value.ValueKind != JsonValueKind.String
                        || value.GetString() is not { Length: > 0 } parsed)
                    {
                        throw new CredentialException(
                            "Invalid database credential file",
                            CredentialErrorCodes.InvalidSecretsFile,
                            secretsFile);
                    }
                    stored = parsed;
                }
                catch (JsonException)
                {
                    throw new CredentialException(
                        "Invalid database credential file",
                        CredentialErrorCodes.InvalidSecretsFile,
                        secretsFile);
                }
                return DecodeSecretChecked(stored);
            }
            if (HasExistingDatastore(dataDir))
            {
                throw new CredentialException(
                    "Existing datastore has no credential file; recovery is required",
                    CredentialErrorCodes.InvalidSecretsFile,
                    secretsFile);
            }
            string password = RandomPassword();
            var payload = new Dictionary<string, string>
            {
                ["surrealPassword"] = EncodeSecret(password),
            };
            WriteSecretFile(secretsFile, JsonSerializer.Serialize(payload, SecretsJsonOptions) + "\n");
            return password;
        }

        /// <summary>
        /// Generates a random base64url password.
        ///
        /// A random-source failure stops startup rather than falling back to a
        /// deterministic value, because a placeholder would be a publicly known
        /// password on a loopback service.
        /// </summary>
        private static string RandomPassword()
        {
            byte[] buffer = RandomNumberGenerator.GetBytes(DatabasePasswordBytes);
            return Convert.ToBase64String(buffer)
                .TrimEnd('=')
                .Replace('+', '-')
                .Replace('/', '_');
        }

        /// <summary>
        /// Resolves the SurrealDB credentials to start the database with.
        ///
        /// SurrealDB applies the initial root credentials only when no root user
        /// exists yet, so a freshly generated password has no effect on a
        /// datastore created by an older build. Every host therefore reports one
        /// of three states:
        ///
        ///   - <see cref="CredentialSource.Generated"/> — fresh install,
        ///     random password created.
        ///   - <see cref="CredentialSource.Stored"/> — password read back from
        ///     <c>secrets.json</c>.
        ///   - <see cref="CredentialSource.LegacyUnmigrated"/> — datastore
        ///     exists, no secrets file. The install predates per-install
        ///     credentials and needs an explicit migration; no password is
        ///     returned.
        ///
        /// A migration rotates the datastore to a provisioned password and only
        /// then persists it, so <see cref="CredentialSource.Migrated"/> is reported
        /// for the launch that performed the rotation; later launches report
        /// <see cref="CredentialSource.Stored"/>. The probe password a legacy
        /// datastore is offered once lives in scripts/lib/credential-migration.js,
        /// which owns the migration for every host; this file deliberately keeps
        /// no copy of it.
        /// </summary>
        /// <exception cref="CredentialException">
        /// The credential state cannot be established safely.
        /// </exception>
        public static DatabaseCredentials ResolveDatabaseCredentials(string dataDir)
        {
            string secretsFile = Path.Combine(dataDir, SecretsFilename);
            bool hadSecrets = File.Exists(secretsFile);

            if (!hadSecrets && HasExistingDatastore(dataDir))
            {
                return new DatabaseCredentials
                {
                    User = DatabaseUser,
                    Password = null,
                    MigrationRequired = true,
                    Source = CredentialSource.LegacyUnmigrated,
                };
            }

            string password = EnsureDatabasePassword(dataDir);
            return new DatabaseCredentials
            {
                User = DatabaseUser,
                Password = password,
                MigrationRequired = false,
                Source = hadSecrets ? CredentialSource.Stored : CredentialSource.Generated,
            };
        }

        /// <summary>
        /// Returns the persisted encryption key for dataDir, generating a random
        /// 32-byte key on first use.
        ///
        /// The key is stored obfuscated so it never appears in plaintext on
        /// disk. Legacy plaintext key files are still readable, but any stored
        /// key must have the documented shape: decrypting every saved provider
        /// API key with a truncated or non-hex value would fail long after
        /// startup reported success.
        /// </summary>
        /// <exception cref="CredentialException">
        /// The stored key is unusable or no key can be generated.
        /// </exception>
        public static string EnsureEncryptionKey(string dataDir)
        {
            string keyFile = Path.Combine(dataDir, KeyFilename);
            string? contents = ReadProtectedSecretFile(keyFile);
            if (contents != null)
            {
                string existing = DecodeSecretChecked(contents);
                if (existing.Length != EncryptionKeyBytes * 2 || !IsHex(existing))
                {
                    throw new CredentialException(
                        "Invalid encryption key",
                        CredentialErrorCodes.InvalidSecretValue,
                        keyFile);
                }
                return existing;
            }
            if (HasExistingDatastore(dataDir))
            {
                throw new CredentialException(
                    "Existing datastore has no encryption key; recovery is required",
                    CredentialErrorCodes.InvalidSecretsFile,
                    keyFile);
            }
            string key = Convert.ToHexString(RandomNumberGenerator.GetBytes(EncryptionKeyBytes)).ToLowerInvariant();
            WriteSecretFile(keyFile, EncodeSecret(key));
            return key;
        }

        /// <summary>
        /// True for the encryption-key alphabet. Uppercase digits are accepted
        /// so a legacy key file written by any host stays usable, exactly as
        /// the JavaScript, Rust and Go hosts accept it.
        /// </summary>
        private static bool IsHex(string value)
        {
            foreach (char c in value)
            {
                bool ok = (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F');
                if (!ok)
                {
                    return false;
                }
            }
            return value.Length > 0;
        }

        /// <summary>
        /// Builds the environment variables that carry the database credentials
        /// to the SurrealDB server and the Python backend.
        ///
        /// SurrealDB's own CLI reads SURREAL_USER and SURREAL_PASS. The
        /// upstream backend reads SURREAL_USER and SURREAL_PASSWORD, falling
        /// back to SURREAL_PASS. Both are therefore set to the same value.
        ///
        /// The credentials are passed through the process environment rather
        /// than the command line so they never appear in the process listing.
        ///
        /// A missing password is an error, not a default. Substituting the
        /// legacy root password here is what previously made the legacy case
        /// invisible.
        /// </summary>
        /// <exception cref="CredentialException">
        /// No usable password is available, which means the credential
        /// migration has not run.
        /// </exception>
        public static CredentialEnvironment BuildCredentialEnvironment(DatabaseCredentials credentials)
        {
            if (credentials == null)
            {
                throw new ArgumentNullException(nameof(credentials));
            }
            string? password = credentials.Password;
            if (!IsUsableSecretValue(password))
            {
                throw new CredentialException(
                    "No database password available; credential migration is required",
                    CredentialErrorCodes.InvalidSecretValue);
            }
            string user = credentials.User.Length > 0 ? credentials.User : DatabaseUser;
            return new CredentialEnvironment
            {
                SurrealUser = user,
                SurrealPassword = password,
                SurrealPass = password,
            };
        }
    }
}
