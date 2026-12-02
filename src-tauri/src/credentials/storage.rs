use std::fs;
use std::path::{Path, PathBuf};

#[cfg(any(windows, test))]
use super::codec::strip_user_domain;

/// Restricts a file to the current OS user.
fn restrict_to_current_user(file: &Path) -> bool {
    #[cfg(windows)]
    {
        let user = match std::env::var("USERNAME") {
            Ok(value) if !value.trim().is_empty() => value,
            _ => return false,
        };
        let status = std::process::Command::new("icacls")
            .arg(file)
            .arg("/inheritance:r")
            .arg("/grant:r")
            .arg(format!("{}:F", user))
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .map(|status| status.success())
            .unwrap_or(false);
        status && check_restricted_to_current_user(file)
    }
    #[cfg(not(windows))]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(file, fs::Permissions::from_mode(0o600)).is_ok()
            && check_restricted_to_current_user(file)
    }
}

/// Returns whether `file` is provably readable only by the current OS user.
///
/// The restriction is verified rather than assumed: `icacls` can report success
/// while a second ACE (an explicit grant, or an inherited one the command did
/// not remove) still exposes the secret, and a POSIX mode can be widened again
/// after the fact.
pub(super) fn check_restricted_to_current_user(file: &Path) -> bool {
    #[cfg(windows)]
    {
        use super::codec::current_username;
        let output = match std::process::Command::new("icacls").arg(file).output() {
            Ok(output) if output.status.success() => output,
            _ => return false,
        };
        is_restricted_acl_for_user(&String::from_utf8_lossy(&output.stdout), &current_username())
    }
    #[cfg(not(windows))]
    {
        use std::os::unix::fs::PermissionsExt;
        match fs::metadata(file) {
            Ok(metadata) => is_restricted_posix_mode(metadata.permissions().mode() & 0o777),
            Err(_) => false,
        }
    }
}

/// Classifies `icacls` output as owner-only or not.
///
/// `icacls` interleaves diagnostics (`Successfully processed …`, an unresolved
/// domain trust, a mandatory-integrity label) with the ACL itself, so the ACE
/// lines are isolated before counting. Exactly one non-inherited full-control
/// ACE for a single principal is the only accepted shape.
#[cfg(any(windows, test))]
pub(super) fn is_restricted_acl_listing(listing: &str) -> bool {
    let mut aces = ace_lines(listing);
    matches!(aces.next(), Some(ace) if !ace.contains("(I)") && ace.ends_with("(F)"))
        && aces.next().is_none()
}

/// True when the listing is the restricted shape AND its single ACE grants the
/// named user rather than some other principal.
///
/// The shape classifier alone would accept a full-control ACE for any account:
/// a file granted to `Everyone` is not restricted just because it has exactly
/// one ACE. [`is_restricted_acl_listing`] stays as the shared shape contract
/// (every host asserts the same fixture samples against it), so the principal
/// check is layered on top here instead.
#[cfg(any(windows, test))]
pub(super) fn is_restricted_acl_for_user(listing: &str, username: &str) -> bool {
    is_restricted_acl_listing(listing) && ace_lines(listing).all(|ace| ace_grants_user(ace, username))
}

/// The `icacls` ACE lines of a listing, diagnostics stripped.
#[cfg(any(windows, test))]
fn ace_lines(listing: &str) -> impl Iterator<Item = &str> {
    listing
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .filter(|line| {
            !line.starts_with("Successfully processed")
                && !line.starts_with("Failed processing")
                && !line.starts_with("The trust relationship")
                && !line.starts_with("Mandatory Label")
        })
}

/// The account an `icacls` ACE line grants, when the line can be parsed.
///
/// An ACE renders as `<path> <principal>:(F)` — or, on a wrapped line, just
/// `<principal>:(F)` — so the principal is the token between the final space
/// and the rights mask.
#[cfg(any(windows, test))]
fn ace_principal(ace: &str) -> Option<&str> {
    let rights = ace.trim().strip_suffix("(F)")?;
    let name = rights.strip_suffix(':')?.trim_end();
    let cut = name.rfind(' ')?;
    Some(name[cut + 1..].trim())
}

/// True when the ACE's account is `username`, ignoring the domain qualifier.
///
/// `icacls` resolves the bare account name the restriction command granted into
/// its domain-qualified form, and Windows account names are case-insensitive.
/// A raw SID (`*S-1-…`) cannot be compared against a name and fails closed.
#[cfg(any(windows, test))]
fn ace_grants_user(ace: &str, username: &str) -> bool {
    let Some(principal) = ace_principal(ace) else {
        return false;
    };
    if principal.starts_with('*') || username.is_empty() {
        return false;
    }
    strip_user_domain(principal).eq_ignore_ascii_case(&strip_user_domain(username))
}

/// True when a POSIX mode grants nothing to group or other.
#[cfg(any(not(windows), test))]
pub(super) fn is_restricted_posix_mode(mode: u32) -> bool {
    mode & 0o077 == 0
}

pub(super) fn protected_read(file: &Path) -> Result<Option<String>, String> {
    match fs::read_to_string(file) {
        Ok(contents) => {
            // Verified, not repaired. A file that other accounts can read may
            // already have exposed the secret, and silently tightening the ACL
            // would hide that from the user.
            if !check_restricted_to_current_user(file) {
                return Err("Credential file permissions are too open".into());
            }
            Ok(Some(contents))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err("Could not read credential file".into()),
    }
}

/// Writes `contents` to `file` as an atomic publication.
///
/// The data lands in a temporary file in the destination directory first, is
/// restricted and synced there, and is then hard-linked into place: a crash or
/// failure never leaves a partial or unrestricted file at the final path, and
/// the link fails rather than replacing a credential file that already exists —
/// it may hold the only copy of a password the datastore still accepts.
///
/// Hard links need a filesystem that supports them (NTFS and the usual POSIX
/// filesystems do, and the user-data directory always sits on one).
pub(super) fn protected_write(file: &Path, contents: &str) -> Result<(), String> {
    let parent = file.parent().ok_or("Invalid credential path")?;
    fs::create_dir_all(parent).map_err(|_| "Could not create credential directory")?;
    let temp = temp_sibling(file);
    let result = write_restricted_temp(&temp, contents).and_then(|()| publish(&temp, file));
    if result.is_err() {
        fs::remove_file(&temp).ok();
    }
    result
}

/// A unique sibling of `file`, so two publications racing in the same directory
/// cannot fight over one temporary name.
fn temp_sibling(file: &Path) -> PathBuf {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    let name = file
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("secret");
    file.parent()
        .unwrap_or_else(|| Path::new("."))
        .join(format!(".{}.tmp-{}-{}", name, std::process::id(), nanos))
}

fn write_restricted_temp(temp: &Path, contents: &str) -> Result<(), String> {
    use std::io::Write;
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut output = options
        .open(temp)
        .map_err(|_| "Could not create credential file")?;
    if !restrict_to_current_user(temp) {
        return Err("Could not restrict credential file permissions".into());
    }
    output
        .write_all(contents.as_bytes())
        .map_err(|_| "Could not write credential file")?;
    output
        .sync_all()
        .map_err(|_| "Could not persist credential file")?;
    Ok(())
}

/// Publishes the completed temporary file without replacing a destination that
/// already exists.
///
/// A hard link is atomic and fails when the destination is present on every
/// platform, unlike `rename`, which silently replaces it. Dropping the
/// temporary name afterwards leaves the published file carrying the restriction
/// and contents the temporary file already had.
fn publish(temp: &Path, file: &Path) -> Result<(), String> {
    fs::hard_link(temp, file).map_err(|_| "Could not create credential file")?;
    fs::remove_file(temp).map_err(|_| "Could not publish credential file".into())
}
