using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

namespace OfficeEquityOpenNotebook
{
    public static partial class Credentials
    {
        // The cross-host format writes UTF-8 without a byte-order mark.
        private static readonly Encoding Utf8NoBom = new UTF8Encoding(encoderShouldEmitUTF8Identifier: false);

        /// <summary>
        /// Reports whether an <c>icacls</c> listing proves the file is readable
        /// by exactly one non-inherited entry.
        ///
        /// An inherited entry means the parent directory's accounts keep their
        /// access, which is exactly what the restriction exists to remove, and
        /// no entry at all means the ACL could not be read.
        /// </summary>
        public static bool IsRestrictedAclListing(string? output)
        {
            string? ace = null;
            foreach (string line in AceLines(output))
            {
                if (ace != null)
                {
                    return false;
                }
                if (line.Contains("(I)", StringComparison.Ordinal) ||
                    !line.EndsWith("(F)", StringComparison.Ordinal))
                {
                    return false;
                }
                ace = line;
            }
            return ace != null;
        }

        /// <summary>
        /// Reports whether a listing is both the restricted shape and a grant
        /// to <paramref name="username"/> rather than to some other principal.
        ///
        /// The shape classifier alone would accept a full-control ACE for any
        /// account: a file granted to <c>Everyone</c> is not restricted just
        /// because it has exactly one ACE. <see cref="IsRestrictedAclListing"/>
        /// stays as the shared shape contract (every host asserts the same
        /// fixture samples against it), so the principal check is layered on
        /// top here instead.
        /// </summary>
        public static bool IsRestrictedAclForUser(string? output, string username)
        {
            if (!IsRestrictedAclListing(output))
            {
                return false;
            }
            foreach (string ace in AceLines(output))
            {
                if (!AceGrantsUser(ace, username))
                {
                    return false;
                }
            }
            return true;
        }

        /// <summary>The <c>icacls</c> ACE lines of a listing, diagnostics stripped.</summary>
        private static IEnumerable<string> AceLines(string? output)
        {
            if (output == null)
            {
                yield break;
            }
            foreach (string rawLine in output.Split('\n'))
            {
                string line = rawLine.Trim();
                if (line.Length == 0 || IsAclDiagnostic(line))
                {
                    continue;
                }
                yield return line;
            }
        }

        private static bool IsAclDiagnostic(string line)
        {
            return line.StartsWith("Successfully processed", StringComparison.Ordinal)
                || line.StartsWith("Failed processing", StringComparison.Ordinal)
                || line.StartsWith("The trust relationship", StringComparison.Ordinal)
                // A mandatory integrity label is not a DACL entry; it appears
                // when the process is elevated.
                || line.StartsWith("Mandatory Label", StringComparison.Ordinal);
        }

        /// <summary>
        /// The account an <c>icacls</c> ACE line grants, when the line can be
        /// parsed. An ACE renders as <c>&lt;path&gt; &lt;principal&gt;:(F)</c> —
        /// or, on a wrapped line, just <c>&lt;principal&gt;:(F)</c> — so the
        /// principal is the token between the final space and the rights mask.
        /// </summary>
        private static string? AcePrincipal(string ace)
        {
            string rights = ace.Trim();
            if (!rights.EndsWith("(F)", StringComparison.Ordinal))
            {
                return null;
            }
            rights = rights[..^3];
            if (!rights.EndsWith(":", StringComparison.Ordinal))
            {
                return null;
            }
            string name = rights[..^1].TrimEnd();
            int cut = name.LastIndexOf(' ');
            if (cut < 0)
            {
                return null;
            }
            string principal = name[(cut + 1)..].Trim();
            return principal.Length == 0 ? null : principal;
        }

        /// <summary>
        /// Reports whether an ACE's account is <paramref name="username"/>,
        /// ignoring the domain qualifier. <c>icacls</c> resolves the bare
        /// account name the restriction command granted into its
        /// domain-qualified form, and Windows account names are
        /// case-insensitive. A raw SID (<c>*S-1-…</c>) cannot be compared
        /// against a name and fails closed.
        /// </summary>
        private static bool AceGrantsUser(string ace, string username)
        {
            string? principal = AcePrincipal(ace);
            if (principal == null || principal.StartsWith('*') || username.Length == 0)
            {
                return false;
            }
            return string.Equals(
                StripUserDomain(principal),
                StripUserDomain(username),
                StringComparison.OrdinalIgnoreCase);
        }

        /// <summary>
        /// Reports whether a POSIX mode is owner-only.
        ///
        /// Only the group and other bits are considered, exactly as the Rust
        /// <c>is_restricted_posix_mode</c> and the JavaScript
        /// <c>isRestrictedPosixMode</c> do, so the three hosts agree on every
        /// value the fixture carries.
        /// </summary>
        public static bool IsRestrictedPosixMode(int mode)
        {
            return (mode & 0x3F) == 0;
        }

        /// <summary>
        /// Restricts a file to the current OS user and proves that it took
        /// effect.
        ///
        /// Unlike a best-effort <c>chmod</c>, this re-reads the resulting ACL
        /// and fails when the file is still readable by another principal. The
        /// two files this protects hold the key that decrypts every stored
        /// provider API key and the database password, so "we tried" is not an
        /// acceptable answer.
        /// </summary>
        /// <exception cref="CredentialException">
        /// The file could not be proven owner-only afterwards.
        /// </exception>
        public static void RestrictToCurrentUser(string file)
        {
            bool applied;
            if (OperatingSystem.IsWindows())
            {
                string user = (Environment.GetEnvironmentVariable("USERNAME") ?? string.Empty).Trim();
                applied = user.Length > 0 && TryGrantExclusiveAccess(file, user);
            }
            else
            {
                try
                {
                    File.SetUnixFileMode(file, UnixFileMode.UserRead | UnixFileMode.UserWrite);
                    applied = true;
                }
                catch
                {
                    applied = false;
                }
            }
            if (!applied || !CheckRestrictedToCurrentUser(file))
            {
                throw new CredentialException(
                    $"Could not restrict {Path.GetFileName(file)} to the current user",
                    CredentialErrorCodes.PermissionsTooOpen,
                    file);
            }
        }

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool CreateHardLink(string lpFileName, string lpExistingFileName, IntPtr lpSecurityAttributes);

        private static bool TryGrantExclusiveAccess(string file, string user)
        {
            try
            {
                var startInfo = new ProcessStartInfo
                {
                    FileName = "icacls",
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true,
                };
                startInfo.ArgumentList.Add(file);
                startInfo.ArgumentList.Add("/inheritance:r");
                startInfo.ArgumentList.Add("/grant:r");
                startInfo.ArgumentList.Add($"{user}:F");
                using var process = Process.Start(startInfo);
                if (process == null)
                {
                    return false;
                }
                process.WaitForExit();
                return process.ExitCode == 0;
            }
            catch
            {
                return false;
            }
        }

        /// <summary>
        /// Reports whether <paramref name="file"/> is currently readable only
        /// by the current OS user.
        ///
        /// This is the enforced check: writers call it after restricting, and
        /// readers call it before trusting an existing file, so a secrets file
        /// left world readable by a previous release or by a manual copy is
        /// caught on next start.
        /// </summary>
        public static bool CheckRestrictedToCurrentUser(string file)
        {
            try
            {
                if (OperatingSystem.IsWindows())
                {
                    var startInfo = new ProcessStartInfo
                    {
                        FileName = "icacls",
                        UseShellExecute = false,
                        CreateNoWindow = true,
                        RedirectStandardOutput = true,
                        RedirectStandardError = true,
                    };
                    startInfo.ArgumentList.Add(file);
                    using var process = Process.Start(startInfo);
                    if (process == null)
                    {
                        return false;
                    }
                    string output = process.StandardOutput.ReadToEnd();
                    process.WaitForExit();
                    if (process.ExitCode != 0)
                    {
                        return false;
                    }
                    return IsRestrictedAclForUser(output, CurrentUsername());
                }
                int mode = (int)File.GetUnixFileMode(file);
                return IsRestrictedPosixMode(mode);
            }
            catch
            {
                return false;
            }
        }

        /// <summary>
        /// Writes contents to a file as an atomic publication and enforces the
        /// owner-only restriction.
        ///
        /// The data lands in a temporary sibling first, is restricted and
        /// flushed there, and is then hard-linked into place: a crash or
        /// failure never leaves a partial or unrestricted file at the final
        /// path, and the link fails rather than replacing a credential file
        /// that already exists — it may hold the only copy of a password the
        /// datastore still accepts.
        /// </summary>
        /// <exception cref="CredentialException">
        /// The file could not be created, restricted, and published.
        /// </exception>
        private static void WriteSecretFile(string file, string contents)
        {
            string? directory = Path.GetDirectoryName(file);
            if (!string.IsNullOrEmpty(directory))
            {
                Directory.CreateDirectory(directory);
            }
            string temp = TempSibling(file);
            try
            {
                using (var stream = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                {
                    byte[] payload = Utf8NoBom.GetBytes(contents);
                    stream.Write(payload, 0, payload.Length);
                    stream.Flush(flushToDisk: true);
                }
                RestrictToCurrentUser(temp);
                PublishSecretFile(temp, file);
            }
            finally
            {
                try
                {
                    if (File.Exists(temp))
                    {
                        File.Delete(temp);
                    }
                }
                catch (Exception error) when (error is IOException or UnauthorizedAccessException)
                {
                    // Best effort: a leftover temporary file holds a copy of
                    // an already-published, already-restricted secret.
                }
            }
        }

        private static string TempSibling(string file)
        {
            string? directory = Path.GetDirectoryName(file);
            string name = Path.GetFileName(file);
            string unique = $".{name}.tmp-{Environment.ProcessId}-{DateTime.UtcNow.Ticks}";
            return Path.Combine(string.IsNullOrEmpty(directory) ? "." : directory, unique);
        }

        /// <summary>
        /// Publishes the completed temporary file without replacing a
        /// credential file that already exists.
        ///
        /// A hard link is atomic and fails when the destination is present,
        /// unlike a move, which would replace the only copy of a password the
        /// datastore still accepts. Dropping the temporary name afterwards
        /// leaves the published file carrying the restriction and contents the
        /// temporary file already had.
        /// </summary>
        private static void PublishSecretFile(string temp, string file)
        {
            if (OperatingSystem.IsWindows())
            {
                if (!CreateHardLink(file, temp, IntPtr.Zero))
                {
                    throw new CredentialException(
                        "Could not create credential file",
                        CredentialErrorCodes.InvalidSecretsFile,
                        file);
                }
            }
            else
            {
                // File.Move throws when the destination exists, matching the
                // Windows hard-link behavior.
                File.Move(temp, file);
            }
        }

        /// <summary>
        /// Reads a secrets file, enforcing that it is owner-only.
        ///
        /// The permission check happens before the contents are used so a
        /// secret that another account may already have read is never treated
        /// as trustworthy.
        /// </summary>
        /// <returns>The contents, or null when the file is absent.</returns>
        private static string? ReadProtectedSecretFile(string file)
        {
            string contents;
            try
            {
                contents = File.ReadAllText(file, Utf8NoBom);
            }
            catch (FileNotFoundException)
            {
                return null;
            }
            catch (DirectoryNotFoundException)
            {
                return null;
            }
            catch (Exception error) when (error is IOException or UnauthorizedAccessException)
            {
                throw new CredentialException(
                    "Could not read credential file",
                    CredentialErrorCodes.InvalidSecretsFile,
                    file);
            }
            if (!CheckRestrictedToCurrentUser(file))
            {
                throw new CredentialException(
                    $"{Path.GetFileName(file)} is readable by accounts other than the current user",
                    CredentialErrorCodes.PermissionsTooOpen,
                    file);
            }
            return contents;
        }
    }
}
