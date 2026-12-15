//! Preview media Save As write (MEDIA-04 / FR-PREV-012).
//!
//! The IPC command accepts only an operation-bound Rust lease. The legacy
//! destination-path request remains private to focused service tests.

use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::Path;

use quick_xml::events::Event;
use quick_xml::Reader;
use serde::{Deserialize, Serialize};

use crate::domain::errors::{AppError, AppErrorCode, AppErrorDto};
use crate::services::image_asset_write::{decode_image_bytes, sniff_image_magic, ImageExtension};
use crate::services::path_auth::PathAuthService;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum PreviewMediaKind {
    Png,
    Svg,
    Jpeg,
    Jpg,
    Gif,
    Webp,
}

impl PreviewMediaKind {
    pub fn as_extension(self) -> &'static str {
        match self {
            Self::Png => "png",
            Self::Svg => "svg",
            Self::Jpeg => "jpeg",
            Self::Jpg => "jpg",
            Self::Gif => "gif",
            Self::Webp => "webp",
        }
    }

    fn matches_sniffed(self, sniffed: ImageExtension) -> bool {
        match self {
            Self::Png => sniffed == ImageExtension::Png,
            Self::Jpeg | Self::Jpg => sniffed == ImageExtension::Jpg,
            Self::Gif => sniffed == ImageExtension::Gif,
            Self::Webp => sniffed == ImageExtension::Webp,
            Self::Svg => false,
        }
    }

    fn is_raster(self) -> bool {
        !matches!(self, Self::Svg)
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WritePreviewMediaRequest {
    /// Internal-only canonical path; never accepted from the renderer IPC DTO.
    pub destination_path: String,
    pub bytes_base64: String,
    pub media_kind: PreviewMediaKind,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WritePreviewMediaIpcRequest {
    pub lease_id: String,
    pub bytes_base64: String,
    pub media_kind: PreviewMediaKind,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WritePreviewMediaResponse {
    pub canonical_path: String,
    pub bytes_written: u64,
}

fn path_to_string(path: &Path) -> String {
    path.to_str()
        .map(str::to_string)
        .unwrap_or_else(|| path.display().to_string())
}

fn unique_stamp() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |duration| duration.as_nanos())
}

fn path_extension_matches(path: &Path, kind: PreviewMediaKind) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case(kind.as_extension()))
}

fn invalid_extension_dto() -> AppErrorDto {
    AppErrorDto {
        code: AppErrorCode::InvalidPath,
        message_key: "preview.media.invalidExtension".to_string(),
        safe_details: None,
        retryable: false,
        cause_id: None,
    }
}

fn unsupported_format_dto() -> AppErrorDto {
    AppErrorDto {
        code: AppErrorCode::InvalidArgument,
        message_key: "preview.media.unsupportedFormat".to_string(),
        safe_details: None,
        retryable: false,
        cause_id: None,
    }
}

fn too_large_dto() -> AppErrorDto {
    AppErrorDto {
        code: AppErrorCode::WriteFailed,
        message_key: "preview.media.tooLarge".to_string(),
        safe_details: None,
        retryable: false,
        cause_id: None,
    }
}

fn write_failed_dto() -> AppErrorDto {
    AppErrorDto {
        code: AppErrorCode::WriteFailed,
        message_key: "preview.media.writeFailed".to_string(),
        safe_details: None,
        retryable: true,
        cause_id: None,
    }
}

fn map_decode_error(error: AppErrorDto) -> AppErrorDto {
    if error.message_key == "editor.imagePaste.tooLarge" {
        return too_large_dto();
    }
    if error.message_key == "editor.imagePaste.unsupportedFormat" {
        return unsupported_format_dto();
    }
    error
}

fn validate_svg_bytes(bytes: &[u8]) -> Result<(), AppErrorDto> {
    if bytes.contains(&0) {
        return Err(unsupported_format_dto());
    }
    std::str::from_utf8(bytes).map_err(|_| unsupported_format_dto())?;
    validate_standalone_svg_xml(bytes)?;
    Ok(())
}

fn normalized_url(value: &str) -> String {
    value
        .chars()
        .filter(|character| !character.is_control() && !character.is_whitespace())
        .flat_map(char::to_lowercase)
        .collect()
}

fn is_internal_reference(value: &str) -> bool {
    let normalized = normalized_url(value.trim());
    normalized
        .strip_prefix('#')
        .is_some_and(|identifier| !identifier.is_empty())
        || normalized
            .strip_prefix("url(#")
            .and_then(|reference| reference.strip_suffix(')'))
            .is_some_and(|identifier| !identifier.is_empty() && !identifier.contains(')'))
}

fn contains_external_url_reference(value: &str) -> bool {
    let normalized = normalized_url(value);
    let mut remaining = normalized.as_str();
    while let Some(start) = remaining.find("url(") {
        let after = &remaining[start + 4..];
        let Some(end) = after.find(')') else {
            return true;
        };
        let target = &after[..end];
        if target
            .strip_prefix('#')
            .is_none_or(|identifier| identifier.is_empty())
        {
            return true;
        }
        remaining = &after[end + 1..];
    }
    false
}

fn validate_svg_attributes<'a>(
    element: &[u8],
    attributes: &mut impl Iterator<
        Item = Result<
            quick_xml::events::attributes::Attribute<'a>,
            quick_xml::events::attributes::AttrError,
        >,
    >,
    is_root: bool,
) -> Result<(), AppErrorDto> {
    let element_name = String::from_utf8_lossy(element).to_ascii_lowercase();
    let mut has_svg_namespace = false;
    for attribute in attributes {
        let attribute = attribute.map_err(|_| unsupported_format_dto())?;
        let name = String::from_utf8_lossy(attribute.key.as_ref()).to_ascii_lowercase();
        let value = attribute
            .normalized_value(quick_xml::XmlVersion::Implicit1_0)
            .map_err(|_| unsupported_format_dto())?;
        let value = value.as_ref();
        let normalized = normalized_url(value);
        if value.contains('\\') || value.contains("/*") || value.contains("*/") {
            return Err(unsupported_format_dto());
        }
        if name == "xmlns" {
            has_svg_namespace = value == "http://www.w3.org/2000/svg";
            if !has_svg_namespace {
                return Err(unsupported_format_dto());
            }
        } else if name.starts_with("xmlns:") {
            if name != "xmlns:xlink" || value != "http://www.w3.org/1999/xlink" {
                return Err(unsupported_format_dto());
            }
        } else if name.starts_with("on")
            || name == "src"
            || name == "xlink:src"
            || name == "style" && (value.contains('<') || value.contains('>'))
            || name == "style"
                && ["url(", "expression(", "@import", "javascript:", "vbscript:"]
                    .iter()
                    .any(|needle| normalized.contains(needle))
        {
            return Err(unsupported_format_dto());
        } else if name == "href" || name == "xlink:href" {
            if !is_internal_reference(value) {
                return Err(unsupported_format_dto());
            }
        } else if normalized.contains("javascript:")
            || normalized.contains("vbscript:")
            || normalized.contains("data:")
            || normalized.contains("file:")
            || normalized.contains("blob:")
            || normalized.contains("about:")
            || contains_external_url_reference(value)
            || name.contains(':') && name != "xlink:href"
        {
            return Err(unsupported_format_dto());
        }
    }
    if is_root && !has_svg_namespace {
        return Err(unsupported_format_dto());
    }
    let _ = element_name;
    Ok(())
}

/// Re-validate the standalone contract at the native write boundary. The
/// renderer's DOM sanitizer is authoritative for output shaping, but IPC is a
/// hostile boundary: malformed XML, active elements, namespaces, CSS, and
/// encoded protocols must not reach disk even if the renderer is compromised.
fn validate_standalone_svg_xml(bytes: &[u8]) -> Result<(), AppErrorDto> {
    let mut reader = Reader::from_reader(bytes);
    let mut buffer = Vec::new();
    let mut stack: Vec<Vec<u8>> = Vec::new();
    let mut saw_root = false;
    loop {
        match reader.read_event_into(&mut buffer) {
            Ok(Event::Start(event)) => {
                let name = event.name().as_ref().to_ascii_lowercase();
                if name == b"svg" && !saw_root && stack.is_empty() {
                    validate_svg_attributes(&name, &mut event.attributes(), true)?;
                    saw_root = true;
                } else {
                    if !saw_root
                        || stack.is_empty()
                        || [
                            b"script".as_slice(),
                            b"foreignobject",
                            b"style",
                            b"image",
                            b"img",
                            b"iframe",
                            b"object",
                            b"embed",
                            b"link",
                            b"meta",
                            b"base",
                            b"form",
                            b"handler",
                            b"set",
                            b"animate",
                            b"animatetransform",
                            b"animatemotion",
                        ]
                        .contains(&name.as_slice())
                        || name.contains(&b':')
                    {
                        return Err(unsupported_format_dto());
                    }
                    validate_svg_attributes(&name, &mut event.attributes(), false)?;
                }
                stack.push(name);
            }
            Ok(Event::Empty(event)) => {
                let name = event.name().as_ref().to_ascii_lowercase();
                if !saw_root && name != b"svg" {
                    return Err(unsupported_format_dto());
                }
                if [
                    b"script".as_slice(),
                    b"foreignobject",
                    b"style",
                    b"image",
                    b"img",
                    b"iframe",
                    b"object",
                    b"embed",
                    b"link",
                    b"meta",
                    b"base",
                    b"form",
                    b"handler",
                    b"set",
                    b"animate",
                    b"animatetransform",
                    b"animatemotion",
                ]
                .contains(&name.as_slice())
                    || name.contains(&b':')
                {
                    return Err(unsupported_format_dto());
                }
                validate_svg_attributes(&name, &mut event.attributes(), !saw_root)?;
                saw_root = true;
            }
            Ok(Event::End(event)) => {
                let name = event.name().as_ref().to_ascii_lowercase();
                if stack.pop().as_deref() != Some(name.as_slice()) {
                    return Err(unsupported_format_dto());
                }
            }
            Ok(Event::Decl(_) | Event::Comment(_) | Event::Text(_)) => {}
            Ok(Event::Eof) => break,
            Ok(Event::DocType(_) | Event::GeneralRef(_) | Event::CData(_) | Event::PI(_))
            | Err(_) => return Err(unsupported_format_dto()),
        }
        buffer.clear();
    }
    if !saw_root || !stack.is_empty() {
        return Err(unsupported_format_dto());
    }
    Ok(())
}

fn write_temp_then_rename(parent: &Path, dest: &Path, bytes: &[u8]) -> Result<(), AppErrorDto> {
    let temp_path = parent.join(format!(".mw-preview-media-{}.tmp", unique_stamp()));
    let write_result = (|| -> Result<(), AppErrorDto> {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp_path)
            .map_err(|_| write_failed_dto())?;
        file.write_all(bytes).map_err(|_| write_failed_dto())?;
        file.flush().map_err(|_| write_failed_dto())?;
        file.sync_all().map_err(|_| write_failed_dto())?;
        Ok(())
    })();
    if let Err(error) = write_result {
        let _ = fs::remove_file(&temp_path);
        return Err(error);
    }
    if fs::rename(&temp_path, dest).is_err() {
        let _ = fs::remove_file(&temp_path);
        return Err(write_failed_dto());
    }
    if let Ok(dir) = File::open(parent) {
        let _ = dir.sync_all();
    }
    Ok(())
}

/// Write preview media bytes to an already-authorized destination (MEDIA-04).
pub fn write_preview_media_file(
    auth: &PathAuthService,
    request: &WritePreviewMediaRequest,
) -> Result<WritePreviewMediaResponse, AppErrorDto> {
    let resolved = auth.resolve_authorized_path(&request.destination_path)?;
    write_preview_media_file_at(auth, &resolved, request)
}

/// Write to the exact path consumed from a Rust-issued Save lease. No root
/// membership is required because the lease itself is the one-use authority.
pub fn write_preview_media_file_at(
    auth: &PathAuthService,
    resolved: &crate::services::path_auth::ResolvedPath,
    request: &WritePreviewMediaRequest,
) -> Result<WritePreviewMediaResponse, AppErrorDto> {
    let dest_input = &resolved.canonical;
    if !path_extension_matches(dest_input, request.media_kind) {
        return Err(invalid_extension_dto());
    }

    // Parent must already exist — never mkdir missing parents (HTML export D5 parity).
    let parent_for_check = if dest_input.is_absolute() {
        dest_input
            .parent()
            .ok_or(AppError::InvalidPath)
            .map_err(AppErrorDto::from)?
            .to_path_buf()
    } else {
        let cwd = std::env::current_dir()
            .map_err(|_| AppError::InvalidPath)
            .map_err(AppErrorDto::from)?;
        cwd.join(dest_input)
            .parent()
            .ok_or(AppError::InvalidPath)
            .map_err(AppErrorDto::from)?
            .to_path_buf()
    };
    if !parent_for_check.is_dir() {
        return Err(AppError::InvalidPath.into());
    }

    let dest_path = resolved.canonical.clone();

    // W4 / SEC-P8-01-001: after canonicalize, extension must still match mediaKind
    // (symlink remapping e.g. diagram.png → notes.md must not overwrite Markdown).
    if !path_extension_matches(&dest_path, request.media_kind) {
        return Err(invalid_extension_dto());
    }

    let parent = dest_path
        .parent()
        .ok_or(AppError::InvalidPath)
        .map_err(AppErrorDto::from)?
        .to_path_buf();
    if !parent.is_dir() {
        return Err(AppError::InvalidPath.into());
    }
    let _ = auth;

    let decoded = decode_image_bytes(&request.bytes_base64).map_err(map_decode_error)?;

    if request.media_kind.is_raster() {
        let sniffed = sniff_image_magic(&decoded).ok_or_else(unsupported_format_dto)?;
        if !request.media_kind.matches_sniffed(sniffed) {
            return Err(unsupported_format_dto());
        }
    } else {
        validate_svg_bytes(&decoded)?;
    }

    write_temp_then_rename(&parent, &dest_path, &decoded)?;

    Ok(WritePreviewMediaResponse {
        canonical_path: path_to_string(&dest_path),
        bytes_written: decoded.len() as u64,
    })
}

#[cfg(test)]
#[allow(clippy::expect_used, clippy::unwrap_used)]
mod tests {
    use super::*;
    use crate::services::asset_io::MAX_ASSET_BYTES;
    use base64::{engine::general_purpose::STANDARD, Engine};
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(name: &str) -> PathBuf {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("mw-preview-media-{name}-{stamp}"));
        fs::create_dir_all(&dir).expect("mkdir");
        dir
    }

    fn authorized(root: &Path) -> PathAuthService {
        let mut auth = PathAuthService::new();
        auth.grant_persistent_root_for_internal_use(&path_to_string(root))
            .expect("authorize root");
        auth
    }

    fn png_bytes() -> Vec<u8> {
        vec![0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x01]
    }

    fn png_b64() -> String {
        STANDARD.encode(png_bytes())
    }

    fn svg_b64() -> String {
        STANDARD.encode(b"<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>")
    }

    #[test]
    fn happy_path_png_write() {
        let root = temp_dir("happy-png");
        let dest = root.join("diagram.png");
        let auth = authorized(&root);
        let response = write_preview_media_file(
            &auth,
            &WritePreviewMediaRequest {
                destination_path: path_to_string(&dest),
                bytes_base64: png_b64(),
                media_kind: PreviewMediaKind::Png,
            },
        )
        .expect("write");
        assert_eq!(response.bytes_written, png_bytes().len() as u64);
        assert_eq!(fs::read(&dest).expect("read"), png_bytes());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn happy_path_svg_write() {
        let root = temp_dir("happy-svg");
        let dest = root.join("diagram.svg");
        let auth = authorized(&root);
        let response = write_preview_media_file(
            &auth,
            &WritePreviewMediaRequest {
                destination_path: path_to_string(&dest),
                bytes_base64: svg_b64(),
                media_kind: PreviewMediaKind::Svg,
            },
        )
        .expect("write");
        assert!(response.bytes_written > 0);
        assert!(fs::read_to_string(&dest).expect("read").contains("<svg"));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn rejects_extension_mismatch_on_request() {
        let root = temp_dir("ext-mismatch");
        let dest = root.join("diagram.md");
        let auth = authorized(&root);
        let err = write_preview_media_file(
            &auth,
            &WritePreviewMediaRequest {
                destination_path: path_to_string(&dest),
                bytes_base64: png_b64(),
                media_kind: PreviewMediaKind::Png,
            },
        )
        .expect_err("ext");
        assert_eq!(err.message_key, "preview.media.invalidExtension");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn rejects_unauthorized_path() {
        let root = temp_dir("unauthorized");
        let other = temp_dir("other-root");
        let dest = other.join("diagram.png");
        let auth = authorized(&root);
        let err = write_preview_media_file(
            &auth,
            &WritePreviewMediaRequest {
                destination_path: path_to_string(&dest),
                bytes_base64: png_b64(),
                media_kind: PreviewMediaKind::Png,
            },
        )
        .expect_err("scope");
        assert_eq!(err.code, AppErrorCode::OutsideAuthorizedScope);
        let _ = fs::remove_dir_all(&root);
        let _ = fs::remove_dir_all(&other);
    }

    #[test]
    fn rejects_missing_parent() {
        let root = temp_dir("missing-parent");
        let dest = root.join("missing").join("diagram.png");
        let auth = authorized(&root);
        let err = write_preview_media_file(
            &auth,
            &WritePreviewMediaRequest {
                destination_path: path_to_string(&dest),
                bytes_base64: png_b64(),
                media_kind: PreviewMediaKind::Png,
            },
        )
        .expect_err("parent");
        assert_eq!(err.code, AppErrorCode::InvalidPath);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn rejects_magic_sniff_mismatch() {
        let root = temp_dir("magic-mismatch");
        let dest = root.join("diagram.png");
        let auth = authorized(&root);
        // JPEG SOI masquerading as .png
        let jpeg = STANDARD.encode([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10]);
        let err = write_preview_media_file(
            &auth,
            &WritePreviewMediaRequest {
                destination_path: path_to_string(&dest),
                bytes_base64: jpeg,
                media_kind: PreviewMediaKind::Png,
            },
        )
        .expect_err("magic");
        assert_eq!(err.message_key, "preview.media.unsupportedFormat");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn rejects_oversize_payload() {
        let root = temp_dir("oversize");
        let dest = root.join("diagram.png");
        let auth = authorized(&root);
        let huge = "A".repeat((MAX_ASSET_BYTES as usize + 1024) * 4 / 3);
        let err = write_preview_media_file(
            &auth,
            &WritePreviewMediaRequest {
                destination_path: path_to_string(&dest),
                bytes_base64: huge,
                media_kind: PreviewMediaKind::Png,
            },
        )
        .expect_err("size");
        assert_eq!(err.message_key, "preview.media.tooLarge");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn rejects_svg_with_nul() {
        let root = temp_dir("svg-nul");
        let dest = root.join("diagram.svg");
        let auth = authorized(&root);
        let with_nul = STANDARD.encode(b"<svg>\0</svg>");
        let err = write_preview_media_file(
            &auth,
            &WritePreviewMediaRequest {
                destination_path: path_to_string(&dest),
                bytes_base64: with_nul,
                media_kind: PreviewMediaKind::Svg,
            },
        )
        .expect_err("nul");
        assert_eq!(err.message_key, "preview.media.unsupportedFormat");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn rejects_active_or_external_svg_at_native_boundary() {
        let root = temp_dir("svg-active");
        let auth = authorized(&root);
        for (name, source) in [
            ("script", b"<svg xmlns=\"http://www.w3.org/2000/svg\"><script/></svg>".as_slice()),
            ("foreign-object", b"<svg xmlns=\"http://www.w3.org/2000/svg\"><foreignObject/></svg>".as_slice()),
            ("style", b"<svg xmlns=\"http://www.w3.org/2000/svg\"><style>rect{fill:red}</style></svg>".as_slice()),
            ("external", b"<svg xmlns=\"http://www.w3.org/2000/svg\"><use href=\"https://evil.example/x\"/></svg>".as_slice()),
            ("fill-url", b"<svg xmlns=\"http://www.w3.org/2000/svg\"><rect fill=\"url(https://evil.example/fill.svg)\"/></svg>".as_slice()),
            ("filter-url", b"<svg xmlns=\"http://www.w3.org/2000/svg\"><rect filter=\"url(https://evil.example/filter.svg#x)\"/></svg>".as_slice()),
            ("mask-url", b"<svg xmlns=\"http://www.w3.org/2000/svg\"><rect mask=\"url(https://evil.example/mask.svg#x)\"/></svg>".as_slice()),
            ("marker-url", b"<svg xmlns=\"http://www.w3.org/2000/svg\"><path marker-start=\"url(https://evil.example/marker.svg#x)\"/></svg>".as_slice()),
            ("encoded-url", b"<svg xmlns=\"http://www.w3.org/2000/svg\"><rect fill=\"u&#x72;l( h t t p s : / / evil.example/x.svg )\"/></svg>".as_slice()),
            ("css-escaped-letter", br#"<svg xmlns="http://www.w3.org/2000/svg"><rect fill="u\72l(https://evil.example/x.svg)"/></svg>"#.as_slice()),
            ("css-escaped-parens", br#"<svg xmlns="http://www.w3.org/2000/svg"><rect filter="url\28https://evil.example/x.svg\29"/></svg>"#.as_slice()),
            ("css-comment-splice", b"<svg xmlns=\"http://www.w3.org/2000/svg\"><rect mask=\"u/**/rl(https://evil.example/x.svg)\"/></svg>".as_slice()),
            ("css-style-comment", b"<svg xmlns=\"http://www.w3.org/2000/svg\"><rect style=\"fill:u/**/rl(https://evil.example/x.svg)\"/></svg>".as_slice()),
            ("case-whitespace-presentation", b"<svg xmlns=\"http://www.w3.org/2000/svg\"><path marker-end=\"UrL ( https://evil.example/x.svg )\"/></svg>".as_slice()),
            ("case-whitespace-style", b"<svg xmlns=\"http://www.w3.org/2000/svg\"><rect style=\"fill:URL (https://evil.example/x.svg)\"/></svg>".as_slice()),
            ("namespace", b"<svg xmlns=\"http://evil.example/svg\"/>".as_slice()),
            ("malformed", b"<svg xmlns=\"http://www.w3.org/2000/svg\"><rect></svg>".as_slice()),
        ] {
            let dest = root.join(format!("{name}.svg"));
            let err = write_preview_media_file(
                &auth,
                &WritePreviewMediaRequest {
                    destination_path: path_to_string(&dest),
                    bytes_base64: STANDARD.encode(source),
                    media_kind: PreviewMediaKind::Svg,
                },
            )
            .expect_err("active SVG must be rejected");
            assert_eq!(err.message_key, "preview.media.unsupportedFormat");
        }
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn accepts_standalone_geometry_and_internal_references() {
        let root = temp_dir("svg-safe");
        let dest = root.join("diagram.svg");
        let auth = authorized(&root);
        let source = br##"<svg xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="g"/><filter id="f"/><mask id="m"/><marker id="k"/></defs><rect fill="url(#g)" filter="url(#f)" mask="url(#m)" marker-start="url(#k)"/><use href="#g"/></svg>"##;
        write_preview_media_file(
            &auth,
            &WritePreviewMediaRequest {
                destination_path: path_to_string(&dest),
                bytes_base64: STANDARD.encode(source),
                media_kind: PreviewMediaKind::Svg,
            },
        )
        .expect("safe SVG");
        let _ = fs::remove_dir_all(&root);
    }

    /// W4: `diagram.png` symlink → `notes.md` must not overwrite Markdown.
    #[test]
    #[cfg(unix)]
    fn rejects_png_symlink_to_markdown_target() {
        use std::os::unix::fs::symlink;

        let root = temp_dir("symlink-png-to-md");
        let md_target = root.join("notes.md");
        fs::write(&md_target, "sacred markdown\n").expect("write md");
        let before = fs::read(&md_target).expect("before");
        let link = root.join("diagram.png");
        symlink(&md_target, &link).expect("symlink");

        let auth = authorized(&root);
        let err = write_preview_media_file(
            &auth,
            &WritePreviewMediaRequest {
                destination_path: path_to_string(&link),
                bytes_base64: png_b64(),
                media_kind: PreviewMediaKind::Png,
            },
        )
        .expect_err("symlink to md");
        assert_eq!(err.message_key, "preview.media.invalidExtension");
        assert_eq!(fs::read(&md_target).expect("after"), before);
        let _ = fs::remove_dir_all(&root);
    }
}
