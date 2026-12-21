//! Keeps the Mac awake while audio streams are active.
//!
//! Two separate sleep paths exist on a MacBook:
//!
//! * Idle sleep is held off by `caffeinate -s -i`. `-i` covers an open lid;
//!   `-s` keeps the system in dark wake on AC power, but macOS still sends the
//!   "will sleep" notice to apps during that transition, so audio output stops.
//! * Lid-close sleep is a forced sleep. On Apple Silicon a plain assertion
//!   cannot stop it. The kernel exposes a root-domain state selector
//!   (`kPMSetClamshellSleepState`, selector 12) that disables clamshell sleep
//!   for the whole machine; keep-awake apps use the same interface.
//!
//! This module only disables clamshell sleep while a NetworkAudio session or
//! AirPlay sender is playing AND the Mac is on AC power. On battery the flag
//! is cleared, so closing the lid still sleeps the Mac as intended.
//!
//! The flag is global and survives the caller. To make sure it is always
//! cleared, a small helper process (`audiohubd --clamshell-hold`) holds it and
//! watches its stdin: when this daemon stops or crashes, the pipe closes and
//! the helper clears the flag and exits.

use std::io::{BufRead, BufReader, Read, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::{Duration, Instant};

use crate::{snapshot_sessions, DaemonInner};

const POLL: Duration = Duration::from_secs(1);
const CLAMSHELL_HOLD_ARG: &str = "--clamshell-hold";

#[cfg(target_os = "macos")]
mod clamshell {
    use super::*;
    use std::ffi::{c_char, c_void};
    use std::ptr;

    type KernReturn = i32;
    type MachPort = u32;

    const KERN_SUCCESS: KernReturn = 0;
    const IO_MAIN_PORT_DEFAULT: MachPort = 0;
    const IOPM_SET_CLAMSHELL_SLEEP_STATE: u32 = 12;

    #[link(name = "IOKit", kind = "framework")]
    extern "C" {
        fn IOServiceMatching(name: *const c_char) -> *mut c_void;
        fn IOServiceGetMatchingService(
            main_port: MachPort,
            matching: *mut c_void,
        ) -> u32;
        fn IOServiceOpen(
            service: u32,
            owning_task: MachPort,
            type_: u32,
            connect: *mut u32,
        ) -> KernReturn;
        fn IOConnectCallScalarMethod(
            connection: u32,
            selector: u32,
            input: *const u64,
            input_count: u32,
            output: *mut u64,
            output_count: *mut u32,
        ) -> KernReturn;
        fn IOServiceClose(connect: u32) -> KernReturn;
        fn IOObjectRelease(object: u32) -> KernReturn;
        static mach_task_self_: MachPort;
    }

    /// Ask IOPMrootDomain to disable (or restore) lid-close sleep globally.
    pub(super) fn set_clamshell_sleep_disabled(disabled: bool) -> Result<(), String> {
        let matching = unsafe { IOServiceMatching(b"IOPMrootDomain\0".as_ptr().cast()) };
        if matching.is_null() {
            return Err("IOServiceMatching(IOPMrootDomain) returned null".into());
        }
        // IOServiceGetMatchingService consumes the matching dictionary.
        let service = unsafe { IOServiceGetMatchingService(IO_MAIN_PORT_DEFAULT, matching) };
        if service == 0 {
            return Err("IOPMrootDomain service not found".into());
        }
        let mut connection: u32 = 0;
        let task = unsafe { mach_task_self_ };
        let open = unsafe { IOServiceOpen(service, task, 0, &mut connection) };
        unsafe {
            let _ = IOObjectRelease(service);
        }
        if open != KERN_SUCCESS || connection == 0 {
            return Err(format!("IOServiceOpen(IOPMrootDomain) failed: {open}"));
        }
        let input = [u64::from(disabled)];
        let mut output_count: u32 = 0;
        let call = unsafe {
            IOConnectCallScalarMethod(
                connection,
                IOPM_SET_CLAMSHELL_SLEEP_STATE,
                input.as_ptr(),
                input.len() as u32,
                ptr::null_mut(),
                &mut output_count,
            )
        };
        unsafe {
            let _ = IOServiceClose(connection);
        }
        if call != KERN_SUCCESS {
            return Err(format!(
                "IOPMrootDomain clamshell sleep state failed: {call}"
            ));
        }
        Ok(())
    }

    /// Safe direction on error: treat an unknown power source as battery, so
    /// lid-close sleep is never disabled without a confirmed power adapter.
    pub(super) fn running_on_ac_power() -> bool {
        Command::new("/usr/bin/pmset")
            .args(["-g", "batt"])
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output()
            .ok()
            .filter(|output| output.status.success())
            .map(|output| String::from_utf8_lossy(&output.stdout).contains("AC Power"))
            .unwrap_or(false)
    }
}

/// Helper process entry: hold clamshell sleep disabled until stdin closes,
/// then restore it. The daemon keeps the write end of the pipe open for as
/// long as the hold is needed. If the daemon dies, the OS closes the pipe and
/// this helper clears the global flag.
#[cfg(target_os = "macos")]
pub fn clamshell_hold_helper() {
    let mut stdout = std::io::stdout();
    if let Err(error) = clamshell::set_clamshell_sleep_disabled(true) {
        let _ = writeln!(stdout, "error:{error}");
        let _ = stdout.flush();
        std::process::exit(1);
    }
    let _ = writeln!(stdout, "ok");
    let _ = stdout.flush();
    let mut stdin = std::io::stdin();
    let mut buffer = [0_u8; 64];
    loop {
        match stdin.read(&mut buffer) {
            Ok(0) | Err(_) => break,
            Ok(_) => {}
        }
    }
    let _ = clamshell::set_clamshell_sleep_disabled(false);
}

#[cfg(not(target_os = "macos"))]
pub fn clamshell_hold_helper() {}

#[cfg(target_os = "macos")]
struct ClamshellHold {
    child: Child,
    stdin: Option<ChildStdin>,
}

#[cfg(target_os = "macos")]
impl ClamshellHold {
    fn start() -> Option<Self> {
        let exe = std::env::current_exe().ok()?;
        let mut child = Command::new(exe)
            .arg(CLAMSHELL_HOLD_ARG)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .ok()?;
        let stdout = child.stdout.take()?;
        let mut reply = String::new();
        let ok = BufReader::new(stdout).read_line(&mut reply).is_ok() && reply.trim() == "ok";
        if !ok {
            let _ = child.kill();
            let _ = child.wait();
            crate::dlog!(
                "power: clamshell hold helper refused: {}",
                reply.trim()
            );
            return None;
        }
        let stdin = child.stdin.take();
        Some(Self { child, stdin })
    }

    fn release(&mut self) {
        // Closing stdin tells the helper to restore normal lid sleep.
        self.stdin.take();
        let deadline = Instant::now() + Duration::from_secs(1);
        loop {
            match self.child.try_wait() {
                Ok(Some(_)) => return,
                Ok(None) if Instant::now() < deadline => {
                    std::thread::sleep(Duration::from_millis(10));
                }
                _ => {
                    let _ = self.child.kill();
                    let _ = self.child.wait();
                    return;
                }
            }
        }
    }
}

#[cfg(target_os = "macos")]
impl Drop for ClamshellHold {
    fn drop(&mut self) {
        self.release();
        // The helper clears the flag on EOF; clear it here as a second guard
        // in case the helper had already crashed or was killed above.
        let _ = clamshell::set_clamshell_sleep_disabled(false);
    }
}

pub(crate) fn watch_loop(inner: Arc<DaemonInner>) {
    if !cfg!(target_os = "macos") {
        return;
    }
    let mut child: Option<Child> = None;
    let mut spawn_failed = false;
    #[cfg(target_os = "macos")]
    let mut clamshell_hold: Option<ClamshellHold> = None;
    #[cfg(target_os = "macos")]
    let mut clamshell_failed = false;
    loop {
        if inner.shutdown.load(Ordering::SeqCst) {
            break;
        }
        let streaming = !snapshot_sessions(&inner).is_empty() || inner.airplay.has_active_session();
        if streaming && child.is_none() && !spawn_failed {
            match Command::new("/usr/bin/caffeinate")
                .args(["-s", "-i", "-w", &std::process::id().to_string()])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
            {
                Ok(spawned) => {
                    child = Some(spawned);
                    spawn_failed = false;
                }
                Err(error) => {
                    spawn_failed = true;
                    crate::dlog!("power: could not start caffeinate: {error}");
                }
            }
        } else if !streaming {
            spawn_failed = false;
            if let Some(mut helper) = child.take() {
                let _ = helper.kill();
                let _ = helper.wait();
            }
        }
        // Reap a helper that exited on its own so the next poll can start a
        // fresh one while the stream is still active.
        if let Some(helper) = child.as_mut() {
            if !matches!(helper.try_wait(), Ok(None)) {
                child = None;
            }
        }
        #[cfg(target_os = "macos")]
        {
            if let Some(hold) = clamshell_hold.as_mut() {
                if !matches!(hold.child.try_wait(), Ok(None)) {
                    // Helper died unexpectedly. Drop it (clears the flag) and
                    // let the next poll retry while streaming on AC.
                    let _ = clamshell_hold.take();
                }
            }
            let lid_guard_enabled = crate::lk(&inner.settings).keep_awake_lid_closed;
            let want_hold =
                streaming && lid_guard_enabled && clamshell::running_on_ac_power();
            if want_hold && clamshell_hold.is_none() && !clamshell_failed {
                match ClamshellHold::start() {
                    Some(hold) => {
                        clamshell_hold = Some(hold);
                        crate::dlog!("power: lid-close sleep disabled while playing on AC power");
                    }
                    None => clamshell_failed = true,
                }
            } else if !want_hold {
                clamshell_failed = false;
                if clamshell_hold.is_some() {
                    let _ = clamshell_hold.take();
                    crate::dlog!("power: lid-close sleep restored");
                }
            }
        }
        std::thread::sleep(POLL);
    }
    if let Some(mut helper) = child.take() {
        let _ = helper.kill();
        let _ = helper.wait();
    }
    #[cfg(target_os = "macos")]
    {
        let _ = clamshell_hold.take();
    }
}
