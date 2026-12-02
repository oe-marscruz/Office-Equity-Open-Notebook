using System;
using System.Collections.Generic;

namespace OfficeEquityOpenNotebook
{
    /// <summary>
    /// Where a resolved database password came from.
    ///
    /// These are the stable string identifiers of the cross-host contract; the
    /// names are asserted against <c>tests/contracts/credentials-cases.json</c>
    /// in every host's test suite.
    /// </summary>
    public enum CredentialSource
    {
        /// <summary>
        /// The install predates per-install credentials: a datastore exists and
        /// no secrets file does. No password is available until a migration
        /// runs, so callers have to handle this case explicitly.
        /// </summary>
        LegacyUnmigrated,

        /// <summary>The password was read back from an existing secret store.</summary>
        Stored,

        /// <summary>The password was generated on this run.</summary>
        Generated,

        /// <summary>
        /// The password was provisioned by rotating a legacy datastore to a
        /// per-install credential.
        ///
        /// This describes the migration that produced the password, not the
        /// state of a later launch: once the password is persisted, subsequent
        /// resolutions report <see cref="Stored"/>.
        /// </summary>
        Migrated,
    }

    /// <summary>
    /// The stable <see cref="CredentialSource"/> identifiers.
    /// </summary>
    public static class CredentialSources
    {
        public const string LegacyUnmigrated = "legacy-unmigrated";
        public const string Stored = "stored";
        public const string Generated = "generated";
        public const string Migrated = "migrated";

        /// <summary>Renders a source as its cross-host identifier.</summary>
        public static string ToIdentifier(CredentialSource source)
        {
            return source switch
            {
                CredentialSource.LegacyUnmigrated => LegacyUnmigrated,
                CredentialSource.Stored => Stored,
                CredentialSource.Generated => Generated,
                CredentialSource.Migrated => Migrated,
                _ => throw new ArgumentOutOfRangeException(nameof(source)),
            };
        }
    }

    /// <summary>
    /// The stable error codes a <see cref="CredentialException"/> can carry.
    ///
    /// Launchers render host-appropriate guidance from the code rather than
    /// matching on message text, which keeps the wording free to change.
    /// </summary>
    public static class CredentialErrorCodes
    {
        public const string InvalidSecretsFile = "invalid-secrets-file";
        public const string InvalidSecretValue = "invalid-secret-value";
        public const string PermissionsTooOpen = "permissions-too-open";
        public const string DatastoreUnreadable = "datastore-unreadable";

        /// <summary>
        /// A legacy datastore rejected the historical probe password, so an
        /// operator has to supply its current password. The datastore is left
        /// untouched: it is the only place that password still exists.
        /// </summary>
        public const string MigrationRejected = "migration-rejected";
    }

    /// <summary>
    /// Thrown when the credential store cannot be used safely.
    /// </summary>
    public sealed class CredentialException : Exception
    {
        public CredentialException(string message, string code, string? path = null)
            : base(message)
        {
            Code = code;
            Path = path;
        }

        /// <summary>One of the <see cref="CredentialErrorCodes"/> identifiers.</summary>
        public string Code { get; }

        /// <summary>The file or directory the failure concerns, when known.</summary>
        public string? Path { get; }
    }

    /// <summary>
    /// The SurrealDB credentials to start the database with.
    /// </summary>
    public sealed class DatabaseCredentials
    {
        /// <summary>The SurrealDB user name.</summary>
        public string User { get; set; } = string.Empty;

        /// <summary>
        /// The SurrealDB password, or null when the install is
        /// <see cref="CredentialSource.LegacyUnmigrated"/> and no password can
        /// be obtained without a migration.
        /// </summary>
        public string? Password { get; set; }

        /// <summary>True when the install needs an explicit credential migration.</summary>
        public bool MigrationRequired { get; set; }

        /// <summary>Where the password came from.</summary>
        public CredentialSource Source { get; set; }

        /// <summary>The source as its cross-host identifier.</summary>
        public string SourceIdentifier => CredentialSources.ToIdentifier(Source);
    }

    /// <summary>
    /// The environment variables that carry database credentials to the
    /// SurrealDB server and the Python backend.
    /// </summary>
    public sealed class CredentialEnvironment
    {
        /// <summary>SURREAL_USER, read by both SurrealDB and the upstream backend.</summary>
        public string SurrealUser { get; set; } = string.Empty;

        /// <summary>SURREAL_PASSWORD, read by the upstream backend.</summary>
        public string SurrealPassword { get; set; } = string.Empty;

        /// <summary>SURREAL_PASS, read by the SurrealDB CLI.</summary>
        public string SurrealPass { get; set; } = string.Empty;

        /// <summary>Renders the environment as name/value pairs.</summary>
        public Dictionary<string, string> AsPairs()
        {
            return new Dictionary<string, string>
            {
                ["SURREAL_USER"] = SurrealUser,
                ["SURREAL_PASSWORD"] = SurrealPassword,
                ["SURREAL_PASS"] = SurrealPass,
            };
        }
    }
}
