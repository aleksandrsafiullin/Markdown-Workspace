use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use crate::domain::errors::AppError;
use crate::domain::file_operations::FileOperationResultDto;
use crate::services::directory_enumeration::{is_link_or_reparse, DirectoryListingService};
use crate::services::document_io::is_path_read_only;
use crate::services::path_auth::{
    canonicalize_path, is_path_within_root, validate_path_input, PathAuthService, ResolvedPath,
};

pub struct FileOperationsContext<'a> {
    pub path_auth: &'a PathAuthService,
    pub listings: &'a DirectoryListingService,
}

pub fn create_file(
    ctx: &FileOperationsContext<'_>,
    parent_path: &str,
    name: &str,
) -> Result<FileOperationResultDto, AppError> {
    validate_entry_name(name)?;
    let parent = resolve_directory(ctx.path_auth, parent_path)?;
    ensure_parent_writable(&parent.canonical)?;
    let target = parent.canonical.join(name);
    ensure_not_exists(&target)?;
    ensure_parent_writable(&target)?;
    fs::File::create_new(&target).map_err(|error| map_io_error(&error))?;
    invalidate_parents(ctx.listings, &parent.canonical, &target);
    Ok(build_result(&target, None, false))
}

pub fn create_folder(
    ctx: &FileOperationsContext<'_>,
    parent_path: &str,
    name: &str,
) -> Result<FileOperationResultDto, AppError> {
    validate_entry_name(name)?;
    let parent = resolve_directory(ctx.path_auth, parent_path)?;
    ensure_parent_writable(&parent.canonical)?;
    let target = parent.canonical.join(name);
    ensure_not_exists(&target)?;
    ensure_parent_writable(&target)?;
    fs::create_dir(&target).map_err(|error| map_io_error(&error))?;
    invalidate_parents(ctx.listings, &parent.canonical, &target);
    Ok(build_result(&target, None, true))
}

pub fn rename_path(
    ctx: &FileOperationsContext<'_>,
    path: &str,
    new_name: &str,
) -> Result<FileOperationResultDto, AppError> {
    validate_entry_name(new_name)?;
    let source = resolve_existing(ctx.path_auth, path)?;
    let parent = source.canonical.parent().ok_or(AppError::InvalidPath)?;
    ensure_parent_writable(parent)?;
    let target = parent.join(new_name);
    if target == source.canonical {
        return Ok(build_result(
            &source.canonical,
            None,
            source_is_dir(&source)?,
        ));
    }
    ensure_not_exists(&target)?;
    ensure_same_root(ctx.path_auth, &source.canonical, &target)?;
    let is_dir = source_is_dir(&source)?;
    fs::rename(&source.canonical, &target).map_err(|error| map_io_error(&error))?;
    invalidate_parents(ctx.listings, parent, &source.canonical);
    invalidate_parents(ctx.listings, parent, &target);
    Ok(build_result(
        &target,
        Some(path_to_string(&source.canonical)),
        is_dir,
    ))
}

pub fn move_path(
    ctx: &FileOperationsContext<'_>,
    source_path: &str,
    destination_dir: &str,
) -> Result<FileOperationResultDto, AppError> {
    let source = resolve_existing(ctx.path_auth, source_path)?;
    let destination = resolve_directory(ctx.path_auth, destination_dir)?;
    ensure_parent_writable(&destination.canonical)?;
    let file_name = source
        .canonical
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or(AppError::InvalidPath)?;
    let target = destination.canonical.join(file_name);
    if target == source.canonical {
        return Ok(build_result(
            &source.canonical,
            None,
            source_is_dir(&source)?,
        ));
    }
    ensure_not_exists(&target)?;
    ensure_same_root(ctx.path_auth, &source.canonical, &target)?;
    ensure_same_root(ctx.path_auth, &source.canonical, &destination.canonical)?;
    let old_parent = source.canonical.parent().ok_or(AppError::InvalidPath)?;
    ensure_parent_writable(old_parent)?;
    ensure_parent_writable(&destination.canonical)?;
    let is_dir = source_is_dir(&source)?;
    fs::rename(&source.canonical, &target).map_err(|error| map_io_error(&error))?;
    invalidate_parents(ctx.listings, old_parent, &source.canonical);
    invalidate_parents(ctx.listings, &destination.canonical, &target);
    Ok(build_result(
        &target,
        Some(path_to_string(&source.canonical)),
        is_dir,
    ))
}

pub fn duplicate_path(
    ctx: &FileOperationsContext<'_>,
    path: &str,
) -> Result<FileOperationResultDto, AppError> {
    let source = resolve_existing(ctx.path_auth, path)?;
    let parent = source.canonical.parent().ok_or(AppError::InvalidPath)?;
    ensure_parent_writable(parent)?;
    let is_dir = source_is_dir(&source)?;
    let base_name = source
        .canonical
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or(AppError::InvalidPath)?;
    let target = unique_duplicate_path(parent, base_name, is_dir)?;
    if is_dir {
        copy_dir_recursive(&source.canonical, &target)?;
    } else {
        copy_new_file(&source.canonical, &target)?;
    }
    invalidate_parents(ctx.listings, parent, &target);
    Ok(build_result(&target, None, is_dir))
}

pub fn trash_path(
    ctx: &FileOperationsContext<'_>,
    path: &str,
) -> Result<FileOperationResultDto, AppError> {
    let source = resolve_existing(ctx.path_auth, path)?;
    let parent = source.canonical.parent().ok_or(AppError::InvalidPath)?;
    ensure_parent_writable(&source.canonical)?;
    let is_dir = source_is_dir(&source)?;
    trash::delete(&source.canonical).map_err(|_| AppError::WriteFailed)?;
    invalidate_parents(ctx.listings, parent, &source.canonical);
    Ok(build_result(
        &source.canonical,
        Some(path_to_string(&source.canonical)),
        is_dir,
    ))
}

/// Workspace roots are stored in canonical OS form. Permit standard system
/// spellings from native pickers without resolving arbitrary aliases.
fn relative_to_root<'a>(path: &'a Path, root: &Path) -> Option<&'a Path> {
    if let Ok(relative) = path.strip_prefix(root) {
        return Some(relative);
    }
    #[cfg(target_os = "macos")]
    for prefix in ["var", "tmp", "etc"] {
        if let Ok(suffix) = root.strip_prefix(Path::new("/private").join(prefix)) {
            return path
                .strip_prefix(Path::new("/").join(prefix).join(suffix))
                .ok();
        }
    }
    #[cfg(windows)]
    if let Some(normal) = root.to_str()?.strip_prefix(r"\\?\") {
        if let Some(share) = normal.strip_prefix(r"UNC\") {
            return path.strip_prefix(format!(r"\\{share}")).ok();
        }
        return path.strip_prefix(normal).ok();
    }
    None
}

fn plain_metadata(path: &Path) -> Result<fs::Metadata, AppError> {
    let metadata = fs::symlink_metadata(path).map_err(|error| map_io_error(&error))?;
    if is_link_or_reparse(&metadata) || !(metadata.is_dir() || metadata.is_file()) {
        return Err(AppError::InvalidPath);
    }
    Ok(metadata)
}

/// Only literal workspace entries may be mutated. Check every component from
/// the authorized root down before canonicalization can erase an alias.
fn resolve_mutation_path(
    path_auth: &PathAuthService,
    path: &str,
    allow_root: bool,
) -> Result<ResolvedPath, AppError> {
    #[cfg(windows)]
    let normalized = path.replace('/', "\\");
    #[cfg(windows)]
    let path = normalized.as_str();
    validate_path_input(path)?;
    let requested = Path::new(path);
    if !requested.is_absolute() {
        return Err(AppError::InvalidPath);
    }
    let (mut checked, relative) = path_auth
        .list_roots()
        .into_iter()
        .find_map(|root| {
            let relative = relative_to_root(requested, Path::new(&root))?;
            Some((PathBuf::from(root), relative))
        })
        .ok_or(AppError::OutsideAuthorizedScope)?;
    if !allow_root && relative.as_os_str().is_empty() {
        return Err(AppError::InvalidPath);
    }
    plain_metadata(&checked)?;
    for component in relative.components() {
        checked.push(component);
        plain_metadata(&checked)?;
    }
    let resolved = path_auth.resolve_authorized_path(path)?;
    if resolved.canonical != checked {
        return Err(AppError::InvalidPath);
    }
    Ok(resolved)
}

fn resolve_directory(path_auth: &PathAuthService, path: &str) -> Result<ResolvedPath, AppError> {
    let resolved = resolve_mutation_path(path_auth, path, true)?;
    if !plain_metadata(&resolved.canonical)?.is_dir() {
        return Err(AppError::InvalidPath);
    }
    Ok(resolved)
}

fn resolve_existing(path_auth: &PathAuthService, path: &str) -> Result<ResolvedPath, AppError> {
    resolve_mutation_path(path_auth, path, false)
}

fn source_is_dir(source: &ResolvedPath) -> Result<bool, AppError> {
    Ok(plain_metadata(&source.canonical)?.is_dir())
}

fn validate_entry_name(name: &str) -> Result<(), AppError> {
    if name.is_empty() || name.contains('\0') {
        return Err(AppError::InvalidPath);
    }
    if name.contains('/') || name.contains('\\') {
        return Err(AppError::InvalidPath);
    }
    if name == "." || name == ".." || (cfg!(windows) && name.contains(':')) {
        return Err(AppError::InvalidPath);
    }
    Ok(())
}

fn ensure_not_exists(path: &Path) -> Result<(), AppError> {
    // Path::exists follows links and reports false for a dangling link.
    match fs::symlink_metadata(path) {
        Ok(_) => Err(AppError::PathAlreadyExists),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(map_io_error(&error)),
    }
}

fn ensure_parent_writable(path: &Path) -> Result<(), AppError> {
    let parent = path.parent().ok_or(AppError::InvalidPath)?;
    if is_path_read_only(parent) {
        return Err(AppError::PermissionDenied);
    }
    Ok(())
}

fn find_containing_root(path_auth: &PathAuthService, canonical: &Path) -> Option<PathBuf> {
    path_auth
        .list_roots()
        .into_iter()
        .filter_map(|root| canonicalize_path(&root).ok())
        .find(|root| is_path_within_root(canonical, root))
}

fn ensure_same_root(
    path_auth: &PathAuthService,
    left: &Path,
    right: &Path,
) -> Result<(), AppError> {
    let left_root = find_containing_root(path_auth, left);
    let right_root = find_containing_root(path_auth, right);
    if left_root.is_none() || right_root.is_none() || left_root != right_root {
        return Err(AppError::CrossRootMove);
    }
    Ok(())
}

fn unique_duplicate_path(
    parent: &Path,
    base_name: &str,
    is_dir: bool,
) -> Result<PathBuf, AppError> {
    let (stem, ext): (String, String) = if is_dir {
        (base_name.to_string(), String::new())
    } else {
        match base_name.rsplit_once('.') {
            Some((stem, extension)) if !extension.is_empty() && !extension.contains('/') => {
                (stem.to_string(), format!(".{extension}"))
            }
            _ => (base_name.to_string(), String::new()),
        }
    };

    for index in 1..1000 {
        let candidate_name = if index == 1 {
            format!("{stem} (copy){ext}")
        } else {
            format!("{stem} (copy {index}){ext}")
        };
        let candidate = parent.join(&candidate_name);
        match ensure_not_exists(&candidate) {
            Ok(()) => return Ok(candidate),
            Err(AppError::PathAlreadyExists) => (),
            Err(error) => return Err(error),
        }
    }
    Err(AppError::WriteFailed)
}

fn copy_new_file(source: &Path, destination: &Path) -> Result<(), AppError> {
    let mut input = fs::File::open(source).map_err(|error| map_io_error(&error))?;
    let permissions = input
        .metadata()
        .map_err(|error| map_io_error(&error))?
        .permissions();
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    // A partial copy must stay private even when the destination is shared.
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut output = options
        .open(destination)
        .map_err(|error| map_io_error(&error))?;
    io::copy(&mut input, &mut output).map_err(|error| map_io_error(&error))?;
    output
        .set_permissions(permissions)
        .map_err(|error| map_io_error(&error))
}

fn copy_dir_recursive(source: &Path, destination: &Path) -> Result<(), AppError> {
    #[cfg(unix)]
    let (directory, permissions) = {
        use std::os::unix::fs::DirBuilderExt;
        let permissions = plain_metadata(source)?.permissions();
        fs::DirBuilder::new()
            .mode(0o700)
            .create(destination)
            .map_err(|error| map_io_error(&error))?;
        let handle = fs::File::open(destination).map_err(|error| map_io_error(&error))?;
        (handle, permissions)
    };
    #[cfg(not(unix))]
    fs::create_dir(destination).map_err(|error| map_io_error(&error))?;
    for entry in fs::read_dir(source).map_err(|error| map_io_error(&error))? {
        let entry = entry.map_err(|error| map_io_error(&error))?;
        let metadata = fs::symlink_metadata(entry.path()).map_err(|error| map_io_error(&error))?;
        if is_link_or_reparse(&metadata) {
            continue;
        }
        let target = destination.join(entry.file_name());
        if metadata.is_dir() {
            copy_dir_recursive(&entry.path(), &target)?;
        } else if metadata.is_file() {
            copy_new_file(&entry.path(), &target)?;
        }
    }
    #[cfg(unix)]
    directory
        .set_permissions(permissions)
        .map_err(|error| map_io_error(&error))?;
    Ok(())
}

fn invalidate_parents(listings: &DirectoryListingService, parent: &Path, affected: &Path) {
    listings.invalidate_directory(&path_to_string(parent));
    if let Some(grandparent) = affected.parent() {
        if grandparent != parent {
            listings.invalidate_directory(&path_to_string(grandparent));
        }
    }
}

fn build_result(
    canonical: &Path,
    previous_path: Option<String>,
    is_dir: bool,
) -> FileOperationResultDto {
    let parent = canonical.parent().map(path_to_string).unwrap_or_default();
    FileOperationResultDto {
        canonical_path: path_to_string(canonical),
        display_path: display_name(canonical),
        previous_path,
        parent_path: parent,
        is_dir,
    }
}

fn display_name(path: &Path) -> String {
    path.file_name()
        .and_then(|name| name.to_str())
        .map(str::to_string)
        .unwrap_or_else(|| path_to_string(path))
}

fn path_to_string(path: &Path) -> String {
    path.to_str()
        .map(str::to_string)
        .unwrap_or_else(|| path.display().to_string())
}

fn map_io_error(error: &io::Error) -> AppError {
    match error.kind() {
        io::ErrorKind::AlreadyExists => AppError::PathAlreadyExists,
        io::ErrorKind::NotFound => AppError::FileNotFound,
        io::ErrorKind::PermissionDenied => AppError::PermissionDenied,
        _ => AppError::WriteFailed,
    }
}

#[cfg(test)]
#[allow(clippy::expect_used, clippy::panic)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(name: &str) -> PathBuf {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |duration| duration.as_nanos());
        let path = std::env::temp_dir().join(format!("mw-file-ops-{name}-{stamp}"));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).expect("create temp dir");
        path
    }

    fn ctx<'a>(
        auth: &'a PathAuthService,
        listings: &'a DirectoryListingService,
    ) -> FileOperationsContext<'a> {
        FileOperationsContext {
            path_auth: auth,
            listings,
        }
    }

    #[test]
    fn create_file_rejects_collision() {
        let root = temp_dir("collision");
        let file = root.join("note.md");
        fs::write(&file, "x").expect("seed");

        let mut auth = PathAuthService::new();
        auth.grant_persistent_root_for_internal_use(&path_to_string(&root))
            .expect("auth");
        let listings = DirectoryListingService::default();

        let result = create_file(&ctx(&auth, &listings), &path_to_string(&root), "note.md");
        assert!(matches!(result, Err(AppError::PathAlreadyExists)));
    }

    #[test]
    fn move_path_rejects_cross_root() {
        let root_a = temp_dir("root-a");
        let root_b = temp_dir("root-b");
        let source = root_a.join("move-me.md");
        fs::write(&source, "body").expect("write");

        let mut auth = PathAuthService::new();
        auth.grant_persistent_root_for_internal_use(&path_to_string(&root_a))
            .expect("auth a");
        auth.grant_persistent_root_for_internal_use(&path_to_string(&root_b))
            .expect("auth b");
        let listings = DirectoryListingService::default();

        let result = move_path(
            &ctx(&auth, &listings),
            &path_to_string(&source),
            &path_to_string(&root_b),
        );
        assert!(matches!(result, Err(AppError::CrossRootMove)));
    }

    #[test]
    fn rename_direct_fs_works_in_temp_dir() {
        let root = temp_dir("direct-rename");
        let source = root.join("a.md");
        fs::write(&source, "x").expect("write");
        let parent = source.parent().expect("parent");
        let target = parent.join("b.md");
        fs::rename(&source, &target).expect("rename");
        assert!(target.exists());
    }

    #[test]
    fn rename_updates_path_within_same_root() {
        let root = temp_dir("rename");
        let source = root.join("old.md");
        fs::write(&source, "body").expect("write");

        let mut auth = PathAuthService::new();
        auth.grant_persistent_root_for_internal_use(&path_to_string(&root))
            .expect("auth");
        let listings = DirectoryListingService::default();
        let source_path = path_to_string(&source);

        auth.resolve_authorized_path(&source_path)
            .expect("resolve before rename");

        let result = rename_path(&ctx(&auth, &listings), &source_path, "new.md")
            .unwrap_or_else(|error| panic!("rename failed: {error:?}"));

        assert!(result.canonical_path.ends_with("new.md"));
        assert!(result
            .previous_path
            .as_deref()
            .expect("previous path")
            .ends_with("old.md"));
        assert!(!source.exists());
        assert!(root.join("new.md").exists());
    }

    #[test]
    fn trash_moves_file_to_os_trash() {
        let root = temp_dir("trash");
        let source = root.join("trash-me.md");
        fs::write(&source, "bye").expect("write");

        let mut auth = PathAuthService::new();
        auth.grant_persistent_root_for_internal_use(&path_to_string(&root))
            .expect("auth");
        let listings = DirectoryListingService::default();

        trash_path(&ctx(&auth, &listings), &path_to_string(&source)).expect("trash");
        assert!(!source.exists());
    }

    #[test]
    fn create_folder_rejects_read_only_parent() {
        let root = temp_dir("readonly");
        let locked = root.join("locked");
        fs::create_dir(&locked).expect("dir");

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mut permissions = fs::metadata(&locked).expect("meta").permissions();
            permissions.set_mode(0o555);
            fs::set_permissions(&locked, permissions).expect("chmod");
        }

        let mut auth = PathAuthService::new();
        auth.grant_persistent_root_for_internal_use(&path_to_string(&root))
            .expect("auth");
        let listings = DirectoryListingService::default();

        let result = create_folder(&ctx(&auth, &listings), &path_to_string(&locked), "child");

        #[cfg(unix)]
        {
            assert!(matches!(result, Err(AppError::PermissionDenied)));
        }

        #[cfg(not(unix))]
        {
            let _ = result;
        }
    }

    #[test]
    fn duplicate_fails_when_parent_read_only() {
        let root = temp_dir("dup-readonly");
        let source = root.join("note.md");
        fs::write(&source, "body").expect("write");

        let mut auth = PathAuthService::new();
        auth.grant_persistent_root_for_internal_use(&path_to_string(&root))
            .expect("auth");
        let listings = DirectoryListingService::default();

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mut permissions = fs::metadata(&root).expect("meta").permissions();
            permissions.set_mode(0o555);
            fs::set_permissions(&root, permissions).expect("chmod");

            let result = duplicate_path(&ctx(&auth, &listings), &path_to_string(&source));
            assert!(matches!(result, Err(AppError::PermissionDenied)));
        }

        #[cfg(not(unix))]
        {
            let _ = auth;
            let _ = listings;
            let _ = source;
        }
    }

    #[test]
    fn trash_fails_when_parent_read_only() {
        let root = temp_dir("trash-readonly");
        let source = root.join("note.md");
        fs::write(&source, "body").expect("write");

        let mut auth = PathAuthService::new();
        auth.grant_persistent_root_for_internal_use(&path_to_string(&root))
            .expect("auth");
        let listings = DirectoryListingService::default();

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mut permissions = fs::metadata(&root).expect("meta").permissions();
            permissions.set_mode(0o555);
            fs::set_permissions(&root, permissions).expect("chmod");
            assert!(is_path_read_only(&root));

            let result = trash_path(&ctx(&auth, &listings), &path_to_string(&source));
            assert!(matches!(result, Err(AppError::PermissionDenied)));
        }

        #[cfg(not(unix))]
        {
            let _ = auth;
            let _ = listings;
            let _ = source;
        }
    }

    #[test]
    #[cfg(unix)]
    fn file_operations_refuse_aliases_and_nested_aliases_before_resolving_targets() {
        use std::os::unix::fs::symlink;
        let root = tempfile::tempdir().expect("sandbox");
        let docs = root.path().join("docs");
        fs::create_dir(&docs).expect("docs");
        let file = docs.join("note.md");
        fs::write(&file, "untouched").expect("seed");
        let alias = root.path().join("alias.md");
        let folder_alias = root.path().join("alias-dir");
        symlink(&file, &alias).expect("file link");
        symlink(&docs, &folder_alias).expect("dir link");
        let mut auth = PathAuthService::new();
        auth.grant_persistent_root_for_internal_use(&path_to_string(root.path()))
            .expect("grant");
        let listings = DirectoryListingService::default();
        let context = ctx(&auth, &listings);
        let destination = path_to_string(root.path());

        let opened = auth
            .resolve_authorized_path(&path_to_string(&alias))
            .expect("authorized read");
        assert_eq!(opened.canonical, fs::canonicalize(&file).expect("target"));
        for path in [&alias, &folder_alias, &folder_alias.join("note.md")] {
            let path = path_to_string(path);
            assert!(matches!(
                rename_path(&context, &path, "renamed"),
                Err(AppError::InvalidPath)
            ));
            assert!(matches!(
                move_path(&context, &path, &destination),
                Err(AppError::InvalidPath)
            ));
            assert!(matches!(
                duplicate_path(&context, &path),
                Err(AppError::InvalidPath)
            ));
            assert!(matches!(
                trash_path(&context, &path),
                Err(AppError::InvalidPath)
            ));
        }
        let directory = path_to_string(&folder_alias);
        assert!(matches!(
            move_path(&context, &path_to_string(&file), &directory),
            Err(AppError::InvalidPath)
        ));
        assert!(matches!(
            create_file(&context, &directory, "other.md"),
            Err(AppError::InvalidPath)
        ));
        assert!(matches!(
            create_folder(&context, &directory, "other"),
            Err(AppError::InvalidPath)
        ));
        assert_eq!(fs::read_to_string(&file).expect("original"), "untouched");
        assert!(alias.is_symlink());
        assert!(folder_alias.is_symlink());
    }

    #[test]
    #[cfg(unix)]
    fn dangling_links_are_occupied_destinations_not_writable_files() {
        use std::os::unix::fs::symlink;
        let root = tempfile::tempdir().expect("sandbox");
        let file = root.path().join("note.md");
        let missing = root.path().join("missing.md");
        fs::write(&file, "original").expect("seed");
        let alias = root.path().join("note (copy).md");
        symlink(&missing, &alias).expect("dangling destination");
        let mut auth = PathAuthService::new();
        let parent = path_to_string(root.path());
        auth.grant_persistent_root_for_internal_use(&parent)
            .expect("grant");
        let listings = DirectoryListingService::default();
        let context = ctx(&auth, &listings);
        assert!(matches!(
            create_file(&context, &parent, "note (copy).md"),
            Err(AppError::PathAlreadyExists)
        ));
        assert!(matches!(
            rename_path(&context, &path_to_string(&file), "note (copy).md"),
            Err(AppError::PathAlreadyExists)
        ));
        let duplicate = duplicate_path(&context, &path_to_string(&file)).expect("unique duplicate");
        assert!(duplicate.canonical_path.ends_with("note (copy 2).md"));
        assert_eq!(
            fs::read_to_string(&duplicate.canonical_path).expect("copy"),
            "original"
        );
        assert!(alias.is_symlink());
        assert!(!missing.exists());
    }

    #[test]
    #[cfg(unix)]
    fn duplicate_preserves_private_directory_and_file_modes() {
        use std::os::unix::fs::PermissionsExt;
        let root = tempfile::tempdir().expect("sandbox");
        let source = root.path().join("private");
        fs::create_dir(&source).expect("directory");
        let file = source.join("secret.md");
        fs::write(&file, "private").expect("source");
        fs::set_permissions(&source, fs::Permissions::from_mode(0o700)).expect("private directory");
        fs::set_permissions(&file, fs::Permissions::from_mode(0o600)).expect("private file");
        let mut auth = PathAuthService::new();
        auth.grant_persistent_root_for_internal_use(&path_to_string(root.path()))
            .expect("grant");
        let listings = DirectoryListingService::default();
        let result =
            duplicate_path(&ctx(&auth, &listings), &path_to_string(&source)).expect("copy");
        let copy = PathBuf::from(result.canonical_path);
        assert_eq!(
            fs::metadata(&copy).expect("directory").permissions().mode() & 0o777,
            0o700
        );
        assert_eq!(
            fs::metadata(copy.join("secret.md"))
                .expect("file")
                .permissions()
                .mode()
                & 0o777,
            0o600
        );
    }

    #[test]
    fn duplicate_skips_symlinks_in_directory() {
        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;

            let root = temp_dir("symlink-dup");
            let source_dir = root.join("source");
            fs::create_dir(&source_dir).expect("dir");
            let real_file = source_dir.join("real.txt");
            fs::write(&real_file, "data").expect("write");
            let link = source_dir.join("link.txt");
            symlink(&real_file, &link).expect("symlink");

            let mut auth = PathAuthService::new();
            auth.grant_persistent_root_for_internal_use(&path_to_string(&root))
                .expect("auth");
            let listings = DirectoryListingService::default();

            let result = duplicate_path(&ctx(&auth, &listings), &path_to_string(&source_dir))
                .expect("duplicate");
            let duplicate_dir = PathBuf::from(&result.canonical_path);
            assert!(duplicate_dir.join("real.txt").exists());
            assert!(!duplicate_dir.join("link.txt").exists());
        }
    }
}
