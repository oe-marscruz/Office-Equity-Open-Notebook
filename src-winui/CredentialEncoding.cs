using System;
using System.Diagnostics.CodeAnalysis;
using System.Security.Cryptography;
using System.Text;

namespace OfficeEquityOpenNotebook
{
    public static partial class Credentials
    {
        /// <summary>Marker prefix identifying an obfuscated value in a secret file.</summary>
        public const string ObfuscationPrefix = "obf:";

        /// <summary>App-specific salt mixed into the obfuscation key derivation.</summary>
        public const string ObfuscationSalt = "Office-Equity-Open-Notebook";

        /// <summary>
        /// Removes a domain qualifier from an account name.
        ///
        /// Windows APIs disagree about whether the account name is
        /// domain-qualified: GetUserNameW reports "cruzmars" while Go's
        /// user.Current reports "UNIVERSITY\cruzmars". The obfuscation key has
        /// to be identical across all hosts, so the domain qualifier is removed
        /// everywhere.
        /// </summary>
        public static string StripUserDomain(string? name)
        {
            string raw = (name ?? string.Empty).Trim();
            if (raw.Length == 0)
            {
                return string.Empty;
            }
            int cut = Math.Max(raw.LastIndexOf('\\'), raw.LastIndexOf('/'));
            return cut >= 0 ? raw.Substring(cut + 1).Trim() : raw;
        }

        /// <summary>
        /// The current OS user name, or an empty string when it cannot be
        /// determined.
        ///
        /// The environment is consulted first because every host can read it,
        /// whereas the OS account APIs differ in what they return. The order is
        /// fixed so that all hosts resolve the same value: USERNAME, then USER,
        /// then the OS account API.
        /// </summary>
        public static string CurrentUsername()
        {
            foreach (string key in new[] { "USERNAME", "USER" })
            {
                string fromEnv = StripUserDomain(Environment.GetEnvironmentVariable(key));
                if (fromEnv.Length > 0)
                {
                    return fromEnv;
                }
            }
            try
            {
                string fromApi = StripUserDomain(Environment.UserName);
                if (fromApi.Length > 0)
                {
                    return fromApi;
                }
            }
            catch
            {
                // Environment.UserName can fail in restricted sandboxes.
            }
            return string.Empty;
        }

        /// <summary>
        /// The current machine name, or an empty string when it cannot be
        /// determined.
        ///
        /// The order is fixed so that all hosts resolve the same value:
        /// COMPUTERNAME, then HOSTNAME, then the OS API.
        /// </summary>
        public static string CurrentHostname()
        {
            foreach (string key in new[] { "COMPUTERNAME", "HOSTNAME" })
            {
                string fromEnv = (Environment.GetEnvironmentVariable(key) ?? string.Empty).Trim();
                if (fromEnv.Length > 0)
                {
                    return fromEnv;
                }
            }
            try
            {
                string fromApi = Environment.MachineName.Trim();
                if (fromApi.Length > 0)
                {
                    return fromApi;
                }
            }
            catch
            {
                // Environment.MachineName can fail in restricted sandboxes.
            }
            return string.Empty;
        }

        /// <summary>
        /// Derives the obfuscation key for the current account and machine.
        /// </summary>
        public static byte[] DeriveObfuscationKey()
        {
            return DeriveObfuscationKeyFrom(CurrentUsername(), CurrentHostname());
        }

        /// <summary>
        /// Derives the obfuscation key for an explicit account and machine name.
        ///
        /// Exposed so that the cross-language parity tests can check a fixed
        /// vector instead of depending on the machine the tests happen to run on.
        /// </summary>
        public static byte[] DeriveObfuscationKeyFrom(string username, string hostname)
        {
            string joined = $"{ObfuscationSalt}|{username}|{hostname}";
            return SHA256.HashData(Encoding.UTF8.GetBytes(joined));
        }

        /// <summary>
        /// Obfuscates data with the machine-bound key.
        ///
        /// The transform is symmetric: applying it twice restores the original
        /// bytes.
        /// </summary>
        public static byte[] XorObfuscate(byte[] data, byte[] key)
        {
            if (key.Length == 0)
            {
                return (byte[])data.Clone();
            }
            byte[] output = new byte[data.Length];
            for (int i = 0; i < data.Length; i++)
            {
                output[i] = (byte)(data[i] ^ key[i % key.Length]);
            }
            return output;
        }

        /// <summary>Obfuscates a secret and encodes it for storage.</summary>
        public static string EncodeSecretWith(string secret, byte[] key)
        {
            byte[] obfuscated = XorObfuscate(Encoding.UTF8.GetBytes(secret), key);
            return ObfuscationPrefix + Convert.ToBase64String(obfuscated);
        }

        /// <summary>
        /// Decodes a stored secret value against an explicit key.
        ///
        /// Values written before the obfuscated format existed are stored in
        /// plaintext and are returned unchanged, so existing installs keep
        /// working.
        /// </summary>
        public static string DecodeSecretWith(string stored, byte[] key)
        {
            string raw = (stored ?? string.Empty).Trim();
            if (!raw.StartsWith(ObfuscationPrefix, StringComparison.Ordinal))
            {
                return raw;
            }
            byte[] obfuscated;
            try
            {
                obfuscated = Convert.FromBase64String(raw.Substring(ObfuscationPrefix.Length));
            }
            catch (FormatException)
            {
                return raw;
            }
            return Encoding.UTF8.GetString(XorObfuscate(obfuscated, key));
        }

        /// <summary>Obfuscates a secret with the machine-bound key and encodes it.</summary>
        public static string EncodeSecret(string secret)
        {
            return EncodeSecretWith(secret, DeriveObfuscationKey());
        }

        /// <summary>
        /// Decodes a stored secret value with the machine-bound key.
        ///
        /// Values written before the obfuscated format existed are stored in
        /// plaintext and are returned unchanged, so existing installs keep
        /// working.
        /// </summary>
        public static string DecodeSecret(string stored)
        {
            return DecodeSecretWith(stored, DeriveObfuscationKey());
        }

        /// <summary>
        /// Decodes a stored secret value with validation.
        ///
        /// Mirrors the Rust <c>decode_checked</c> and the JavaScript
        /// <c>decodeSecretChecked</c>: a value carrying the obfuscation prefix
        /// must be strict base64, must decode to valid UTF-8, and must be a
        /// non-empty string free of control characters. Anything else is
        /// reported rather than passed on, because a mangled password produces
        /// an unactionable connection failure much later in startup.
        /// </summary>
        /// <exception cref="CredentialException">
        /// The stored value cannot be decoded into a usable secret.
        /// </exception>
        public static string DecodeSecretChecked(string stored)
        {
            string raw = (stored ?? string.Empty).Trim();
            string decoded;
            if (raw.StartsWith(ObfuscationPrefix, StringComparison.Ordinal))
            {
                string payload = raw.Substring(ObfuscationPrefix.Length);
                if (!IsStrictBase64(payload, out byte[] bytes))
                {
                    throw new CredentialException("Invalid encoded credential", CredentialErrorCodes.InvalidSecretValue);
                }
                bytes = XorObfuscate(bytes, DeriveObfuscationKey());
                if (!TryDecodeUtf8Strict(bytes, out decoded))
                {
                    throw new CredentialException("Invalid credential encoding", CredentialErrorCodes.InvalidSecretValue);
                }
            }
            else
            {
                decoded = raw;
            }
            if (!IsUsableSecretValue(decoded))
            {
                throw new CredentialException("Invalid credential value", CredentialErrorCodes.InvalidSecretValue);
            }
            return decoded;
        }

        /// <summary>
        /// True when <paramref name="value"/> is a non-empty string without
        /// control characters.
        ///
        /// A control character cannot survive a process environment or a CLI
        /// argument, so such a value can never be a working password.
        /// </summary>
        public static bool IsUsableSecretValue([NotNullWhen(true)] string? value)
        {
            if (string.IsNullOrEmpty(value))
            {
                return false;
            }
            foreach (char c in value)
            {
                if (c < 0x20 || (c >= 0x7f && c <= 0x9f))
                {
                    return false;
                }
            }
            return true;
        }

        /// <summary>
        /// True when <paramref name="value"/> is base64 that round-trips
        /// unchanged.
        ///
        /// <see cref="Convert.FromBase64String(string)"/> throws on invalid
        /// input, but it tolerates several non-canonical encodings, so the
        /// round-trip comparison is what makes the check strict. A corrupted
        /// payload would otherwise decode to a plausible-looking wrong secret.
        /// </summary>
        private static bool IsStrictBase64(string value, out byte[] bytes)
        {
            bytes = Array.Empty<byte>();
            if (value.Length == 0)
            {
                return false;
            }
            try
            {
                bytes = Convert.FromBase64String(value);
            }
            catch (FormatException)
            {
                return false;
            }
            return Convert.ToBase64String(bytes) == value;
        }

        /// <summary>
        /// Decodes UTF-8 without substituting replacement characters.
        ///
        /// <see cref="Encoding.UTF8"/> replaces invalid sequences with U+FFFD
        /// unless it is told to throw, so a corrupted payload would otherwise
        /// look like a valid secret that merely contains odd glyphs.
        /// </summary>
        private static bool TryDecodeUtf8Strict(byte[] bytes, out string decoded)
        {
            try
            {
                decoded = new UTF8Encoding(false, throwOnInvalidBytes: true).GetString(bytes);
                return true;
            }
            catch (DecoderFallbackException)
            {
                decoded = string.Empty;
                return false;
            }
        }
    }
}
