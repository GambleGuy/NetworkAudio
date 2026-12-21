//! Keeps the Mac awake while audio streams are active.
//!
//! `caffeinate -s -i` holds the system-sleep assertion: `-s` is the one that
//! also keeps a MacBook awake with the lid closed, but macOS only grants it
//! while the machine is on AC power; `-i` blocks idle sleep. On battery a
//! closed lid still sleeps the Mac, which is deliberate. `-w <pid>` ties the
//! helper to this daemon, so a daemon that dies without cleaning up takes the
//! assertion down with it instead of leaving the Mac awake forever.
//!
//! Active means a NetworkAudio peer session or an AirPlay sender playing on
//! this Mac. AirPlay is a separate receiver path and has no entry in the
//! session table, so checking only that table let a Mac sleep while it was
//! playing AirPlay from a phone or tablet.
//!
//! The loop is spawned on every platform and returns at once elsewhere.

use std::process::{Child, Command, Stdio};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;

use crate::{snapshot_sessions, DaemonInner};

const POLL: Duration = Duration::from_secs(1);

pub(crate) fn watch_loop(inner: Arc<DaemonInner>) {
    if !cfg!(target_os = "macos") {
        return;
    }
    let mut child: Option<Child> = None;
    let mut spawn_failed = false;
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
        std::thread::sleep(POLL);
    }
    if let Some(mut helper) = child.take() {
        let _ = helper.kill();
        let _ = helper.wait();
    }
}
