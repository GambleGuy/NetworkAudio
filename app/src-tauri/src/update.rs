//! In-app update: download, verify, install and restart.
//!
//! The check in the frontend only decides that a newer release exists and
//! picks the installer asset plus its published SHA-256 checksum. This module
//! does the native work so the UI never handles executable payloads:
//!
//! * only URLs under this repository's release downloads are accepted;
//! * the download is made with the platform's curl and must match the
//!   checksum from the release notes byte for byte;
//! * macOS: the DMG is mounted, the installer package is expanded and its
//!   `NetworkAudio.app` is checked for bundle id, version and code signature.
//!   A detached helper asks for administrator authorization once, runs the
//!   official installer (which closes this process), installs the matching
//!   daemon version from the new bundle and relaunches the new app with
//!   `--after-update`; cancellation leaves the running app alone;
//! * Windows: the NSIS installer is started elevated in passive update mode
//!   (`/P /UPDATE /R /ARGS --after-update`). Passive mode shows the install
//!   progress window without asking questions, preserves data and drivers,
//!   runs the existing post-install bootstrap and starts the new app again.

use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};

const RELEASE_PREFIX: &str = "https://github.com/GambleGuy/NetworkAudio/releases/download/";
const MAC_BUNDLE_ID: &str = "com.gambleguy.networkaudio";
const MAC_APP_PATH: &str = "/Applications/NetworkAudio.app";

#[tauri::command]
pub(crate) async fn install_update(
    app: AppHandle,
    url: String,
    version: String,
    sha256: String,
) -> Result<(), String> {
    let worker = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        install_blocking(&worker, &url, &version, &sha256)
    })
    .await
    .map_err(|error| format!("update task failed: {error}"))?;
    if result.is_ok() {
        // A successful helper normally closes this process through the
        // installer's preinstall step. If the process survived (for example a
        // retry after the app was already replaced), exit after the reply so
        // the frontend can finish its state update first.
        let handle = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(700));
            handle.exit(0);
        });
    }
    result
}

fn install_blocking(
    _app: &AppHandle,
    url: &str,
    version: &str,
    sha256: &str,
) -> Result<(), String> {
    validate_request(url, version, sha256)?;
    let work = scratch_dir(version)?;

    #[cfg(target_os = "macos")]
    {
        install_macos(&work, url, version, sha256)
    }
    #[cfg(target_os = "windows")]
    {
        match install_windows(&work, url, version, sha256) {
            Ok(()) => Ok(()),
            Err(error) => {
                let _ = fs::remove_dir_all(&work);
                Err(error)
            }
        }
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = fs::remove_dir_all(&work);
        Err("In-app updates are available only on macOS and Windows".into())
    }
}

fn validate_request(url: &str, version: &str, sha256: &str) -> Result<(), String> {
    if !url.starts_with(RELEASE_PREFIX) || url.chars().any(char::is_whitespace) {
        return Err("Refused an update outside the NetworkAudio release downloads".into());
    }
    if version.is_empty()
        || version.len() > 32
        || !version.bytes().all(|byte| byte.is_ascii_digit() || byte == b'.')
    {
        return Err("Refused an invalid update version".into());
    }
    if sha256.len() != 64 || !sha256.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("Refused an update without a valid SHA-256 checksum".into());
    }
    Ok(())
}

fn scratch_dir(version: &str) -> Result<PathBuf, String> {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    let dir = std::env::temp_dir().join(format!(
        "networkaudio-update-{version}-{}-{stamp}",
        std::process::id()
    ));
    fs::create_dir_all(&dir)
        .map_err(|error| format!("Could not prepare the update folder: {error}"))?;
    Ok(dir)
}

#[cfg(target_os = "macos")]
fn curl_binary() -> PathBuf {
    PathBuf::from("/usr/bin/curl")
}

#[cfg(target_os = "windows")]
fn curl_binary() -> PathBuf {
    let root = std::env::var_os("SystemRoot")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
    root.join("System32").join("curl.exe")
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn curl_binary() -> PathBuf {
    PathBuf::from("curl")
}

fn sha256_file(path: &Path) -> Result<String, String> {
    let mut file =
        fs::File::open(path).map_err(|error| format!("Could not read the update file: {error}"))?;
    let mut hasher = Sha256::new();
    let mut buffer = [0_u8; 64 * 1024];
    loop {
        let read = file
            .read(&mut buffer)
            .map_err(|error| format!("Could not read the update file: {error}"))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect())
}

fn verify_checksum(path: &Path, expected: &str) -> Result<(), String> {
    let actual = sha256_file(path)?;
    if actual != expected.to_ascii_lowercase() {
        return Err(format!(
            "The downloaded update did not match its published checksum (expected {expected}, got {actual})"
        ));
    }
    Ok(())
}

fn download(url: &str, destination: &Path) -> Result<(), String> {
    let mut command = Command::new(curl_binary());
    command
        .args([
            "-fL",
            "--silent",
            "--show-error",
            "--retry",
            "3",
            "--retry-delay",
            "2",
            "--connect-timeout",
            "20",
            "--max-time",
            "900",
            "-o",
        ])
        .arg(destination)
        .arg(url)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    super::spawn_without_console(&mut command);
    let output = super::command_output_with_timeout(&mut command, Duration::from_secs(900))
        .map_err(|error| format!("Could not download the update: {error}"))?;
    if !output.status.success() {
        let detail = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(format!(
            "Could not download the update: {}",
            if detail.is_empty() {
                "download failed".to_string()
            } else {
                detail
            }
        ));
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn sh_single_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}

#[cfg(target_os = "macos")]
fn run_checked(mut command: Command, label: &str) -> Result<String, String> {
    command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let output = super::command_output_with_timeout(&mut command, Duration::from_secs(180))
        .map_err(|error| format!("{label} failed: {error}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        return Err(format!(
            "{label} failed: {}",
            if !stderr.is_empty() { stderr } else { stdout }
        ));
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

#[cfg(target_os = "macos")]
fn ensure_canonical_mac_app() -> Result<(), String> {
    let executable =
        std::env::current_exe().map_err(|error| format!("Could not locate the app: {error}"))?;
    let app = executable
        .parent()
        .and_then(Path::parent)
        .and_then(Path::parent)
        .ok_or_else(|| "NetworkAudio is not running from an app bundle".to_string())?;
    let actual = fs::canonicalize(app).unwrap_or_else(|_| app.to_path_buf());
    let expected = fs::canonicalize(MAC_APP_PATH).unwrap_or_else(|_| PathBuf::from(MAC_APP_PATH));
    if actual != expected {
        return Err(format!(
            "Move NetworkAudio to {MAC_APP_PATH} and try again."
        ));
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn verify_mac_bundle(app: &Path, version: &str) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;

    let plist = app.join("Contents/Info.plist");
    if !plist.is_file() {
        return Err("The update package does not contain a complete NetworkAudio app".into());
    }
    let identifier = run_checked(
        {
            let mut command = Command::new("/usr/libexec/PlistBuddy");
            command.args(["-c", "Print :CFBundleIdentifier"]).arg(&plist);
            command
        },
        "read bundle identifier",
    )?;
    if identifier != MAC_BUNDLE_ID {
        return Err("The update package does not contain NetworkAudio".into());
    }
    let found = run_checked(
        {
            let mut command = Command::new("/usr/libexec/PlistBuddy");
            command
                .args(["-c", "Print :CFBundleShortVersionString"])
                .arg(&plist);
            command
        },
        "read bundle version",
    )?;
    if found != version {
        return Err(format!(
            "The update package has version {found}, expected {version}"
        ));
    }
    run_checked(
        {
            let mut command = Command::new("/usr/bin/codesign");
            command.args(["--verify", "--deep", "--strict"]).arg(app);
            command
        },
        "verify the new app signature",
    )?;
    let script = app.join("Contents/Resources/installer/install-daemon.sh");
    let metadata = fs::symlink_metadata(&script)
        .map_err(|_| "The update package is missing its daemon installer".to_string())?;
    if !metadata.file_type().is_file() || metadata.permissions().mode() & 0o111 == 0 {
        return Err("The update package has an invalid daemon installer".into());
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn install_macos(
    work: &Path,
    url: &str,
    version: &str,
    sha256: &str,
) -> Result<(), String> {
    let prepared = (|| -> Result<(PathBuf, String), String> {
        ensure_canonical_mac_app()?;
        let dmg = work.join("NetworkAudio.dmg");
        download(url, &dmg)?;
        verify_checksum(&dmg, sha256)?;

        let mount = work.join("mnt");
        fs::create_dir_all(&mount)
            .map_err(|error| format!("Could not prepare the update mount: {error}"))?;
        run_checked(
            {
                let mut command = Command::new("/usr/bin/hdiutil");
                command
                    .args([
                        "attach",
                        "-nobrowse",
                        "-readonly",
                        "-noautoopen",
                        "-mountpoint",
                    ])
                    .arg(&mount)
                    .arg(&dmg);
                command
            },
            "mount the update disk image",
        )?;

        let inspected = (|| -> Result<(PathBuf, String), String> {
            let pkg = mount.join("Install NetworkAudio.pkg");
            if !pkg.is_file() {
                return Err("The update disk image has no installer package".into());
            }
            let expanded = work.join("expanded");
            run_checked(
                {
                    let mut command = Command::new("/usr/sbin/pkgutil");
                    command.args(["--expand-full"]).arg(&pkg).arg(&expanded);
                    command
                },
                "expand the update installer",
            )?;
            let app = expanded.join("NetworkAudioApp.pkg/Payload/NetworkAudio.app");
            verify_mac_bundle(&app, version)?;
            let daemon_digest = sha256_file(
                &app.join("Contents/Resources/installer/install-daemon.sh"),
            )?;
            // Copy the package out before detaching so the privileged helper
            // keeps a stable, local file to install.
            let package_copy = work.join("Install NetworkAudio.pkg");
            fs::copy(&pkg, &package_copy)
                .map_err(|error| format!("Could not stage the update installer: {error}"))?;
            Ok((package_copy, daemon_digest))
        })();

        let _ = run_checked(
            {
                let mut command = Command::new("/usr/bin/hdiutil");
                command.args(["detach"]).arg(&mount).arg("-quiet");
                command
            },
            "detach the update disk image",
        );
        inspected
    })();

    let (package, daemon_digest) = match prepared {
        Ok(value) => value,
        Err(error) => {
            let _ = fs::remove_dir_all(work);
            return Err(error);
        }
    };

    let root_script = format!(
        "set -eu\n\
         /usr/sbin/installer -pkg {pkg} -target /\n\
         SRC='/Applications/NetworkAudio.app/Contents/Resources/installer/install-daemon.sh'\n\
         d=$(/usr/bin/mktemp -d /private/tmp/networkaudio-update-daemon.XXXXXX)\n\
         trap '/bin/rm -rf \"$d\"' EXIT\n\
         /usr/bin/install -o root -g wheel -m 0700 \"$SRC\" \"$d/install-daemon.sh\"\n\
         got=$(/usr/bin/shasum -a 256 \"$d/install-daemon.sh\" | /usr/bin/awk '{{print $1}}')\n\
         [ \"$got\" = '{digest}' ]\n\
         /bin/sh \"$d/install-daemon.sh\"\n",
        pkg = sh_single_quote(&package.to_string_lossy()),
        digest = daemon_digest,
    );
    let result_file = work.join("result");
    let helper = work.join("update-helper.sh");
    let helper_source = format!(
        "#!/bin/sh\n\
         WORK={work}\n\
         RESULT=\"$WORK/result\"\n\
         if /usr/bin/osascript -e 'on run argv' -e 'do shell script (item 1 of argv) with administrator privileges' -e 'end run' {root} >/dev/null 2>>\"$WORK/helper.log\"; then\n\
         \x20 printf 'ok\\n' > \"$RESULT\"\n\
         \x20 /bin/sleep 1\n\
         \x20 /usr/bin/open -na /Applications/NetworkAudio.app --args --after-update >>\"$WORK/helper.log\" 2>&1 || true\n\
         else\n\
         \x20 status=$?\n\
         \x20 printf 'error:%s\\n' \"$status\" > \"$RESULT\"\n\
         \x20 if ! /usr/bin/pgrep -f '/Applications/NetworkAudio.app/Contents/MacOS/audiohub-app' >/dev/null 2>&1; then\n\
         \x20   /usr/bin/open -na /Applications/NetworkAudio.app >>\"$WORK/helper.log\" 2>&1 || true\n\
         \x20 fi\n\
         fi\n\
         /bin/sleep 2\n\
         /bin/rm -rf \"$WORK\"\n",
        work = sh_single_quote(&work.to_string_lossy()),
        root = sh_single_quote(&root_script),
    );
    if let Err(error) = fs::write(&helper, helper_source) {
        let _ = fs::remove_dir_all(work);
        return Err(format!("Could not prepare the update helper: {error}"));
    }
    if let Err(error) = Command::new("/bin/sh")
        .arg(&helper)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
    {
        let _ = fs::remove_dir_all(work);
        return Err(format!("Could not start the update helper: {error}"));
    }

    let deadline = Instant::now() + Duration::from_secs(900);
    loop {
        if let Ok(text) = fs::read_to_string(&result_file) {
            let trimmed = text.trim();
            if trimmed == "ok" {
                return Ok(());
            }
            let log = fs::read_to_string(work.join("helper.log")).unwrap_or_default();
            let detail = log
                .lines()
                .rev()
                .find(|line| !line.trim().is_empty())
                .map(str::trim)
                .unwrap_or("authorization cancelled or installer failed");
            return Err(format!("Update failed: {detail}"));
        }
        if Instant::now() >= deadline {
            return Err("The update timed out before the installer answered".into());
        }
        std::thread::sleep(Duration::from_millis(200));
    }
}

#[cfg(target_os = "windows")]
fn verify_windows_installer(path: &Path) -> Result<(), String> {
    let mut file =
        fs::File::open(path).map_err(|error| format!("Could not read the update file: {error}"))?;
    let mut magic = [0_u8; 2];
    file.read_exact(&mut magic)
        .map_err(|_| "The downloaded update is not a Windows installer".to_string())?;
    if &magic != b"MZ" {
        return Err("The downloaded update is not a Windows installer".into());
    }
    Ok(())
}

#[cfg(target_os = "windows")]
fn launch_windows_installer(installer: &Path) -> Result<(), String> {
    use std::ffi::OsStr;
    use std::mem::size_of;
    use std::os::windows::ffi::OsStrExt;

    use windows::core::{HRESULT, PCWSTR};
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::UI::Shell::{
        ShellExecuteExW, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW,
    };
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    fn wide(value: &OsStr) -> Vec<u16> {
        value.encode_wide().chain(std::iter::once(0)).collect()
    }

    let verb = wide(OsStr::new("runas"));
    let file = wide(installer.as_os_str());
    // Passive update mode: Tauri's NSIS script shows its installation page
    // with a progress bar, skips every prompt, stops the old app, preserves
    // user data and the driver, runs post-install bootstrap, and `/R` starts
    // the new app again as the interactive user. `/P` is required here so
    // the user sees that the update is still running after the app closes.
    let parameters = wide(OsStr::new("/P /UPDATE /R /ARGS --after-update"));
    let mut execute = SHELLEXECUTEINFOW {
        cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_NOCLOSEPROCESS,
        lpVerb: PCWSTR::from_raw(verb.as_ptr()),
        lpFile: PCWSTR::from_raw(file.as_ptr()),
        lpParameters: PCWSTR::from_raw(parameters.as_ptr()),
        nShow: SW_SHOWNORMAL.0,
        ..Default::default()
    };
    if let Err(error) = unsafe { ShellExecuteExW(&mut execute) } {
        if error.code() == HRESULT::from_win32(audiohub_vad_helper::WIN32_ERROR_UAC_CANCELLED) {
            return Err("Update cancelled".into());
        }
        return Err(format!("Windows could not start the update installer: {error}"));
    }
    if !execute.hProcess.0.is_null() {
        // The installer runs independently; release our duplicate handle now.
        unsafe {
            let _ = CloseHandle(execute.hProcess);
        }
    }
    Ok(())
}

#[cfg(target_os = "windows")]
fn install_windows(
    work: &Path,
    url: &str,
    _version: &str,
    sha256: &str,
) -> Result<(), String> {
    let installer = work.join("NetworkAudio-setup.exe");
    download(url, &installer)?;
    verify_checksum(&installer, sha256)?;
    verify_windows_installer(&installer)?;
    launch_windows_installer(&installer)
}
