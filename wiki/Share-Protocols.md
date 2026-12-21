# Share Protocols

Share Protocols is the **Sharing** tab. It lets an ordinary phone, tablet or
computer send audio into an NetworkAudio machine without that device first becoming
an NetworkAudio peer.

The tab exists only in **Share** mode. Switching to Mode A or Mode B stops the
receiver and removes the tab from the navigation — but your Enable AirPlay
switch, advertised name and password are kept, and returning to Share mode
starts the receiver again with the same settings. While this machine is in Mode A
or Mode B, senders do not discover it.

---

## AirPlay

The receiver implements **AirPlay 2**, and is **audio only**. The protocol
engine is written for NetworkAudio rather than adapted from an existing receiver,
but it embeds two Apple-derived interoperability assets — an AirPort Express
private key and four FairPlay `fp-setup` response records — both compiled in
and selected by default. The project's own source ledger states that their
presence means the receiver is **not** a clean-room artifact. If you intend to
redistribute NetworkAudio, read
[NOTICE.md](https://github.com/GambleGuy/NetworkAudio/blob/main/NOTICE.md) first.

Classic AirPlay 1 / RAOP is **not** supported. The RAOP tree was removed from
the source entirely; only `_airplay._tcp` is advertised.

### Turning it on

Turn on **Enable AirPlay**, then select the advertised NetworkAudio name from the
sender's system sound-output menu. While the receiver is off, its area shows
only this master switch; the Settings and Status rows stay hidden.

Once it is on, open **Settings** — the sheet is titled **AirPlay Settings** — to
change the advertised name or password. The row beside it summarises the current
name and whether a password is **Set** or **None**.

The default advertised name is `NetworkAudio — <this machine>`, using the service's
own machine name. A custom name is useful on macOS, where the built-in AirPlay
Receiver may already advertise the same computer. The name field accepts up to
48 characters, and the resulting name is truncated to fit a 63-byte DNS label.

NetworkAudio picks a free control port on first start rather than assuming 5000 or
7000 is available, so both receivers can remain enabled at once. See
[Network notes](#network-notes) for what that means for a firewall rule.

### Status

The Status row appears only while Enable AirPlay is on. It can read:

| Status | Meaning |
|---|---|
| `Starting…` | The switch is on and the listener is not up yet. |
| `Listening · AirPlay 2 port <port>` | Running. The port is the real bound port. |
| `Listening · AirPlay 2 port <port> · The receiver is running with a warning` | Audio is fine; **volume sync** failed in one direction. See [Volume](#volume). |
| `Receiver startup failed. Check the service log.` | The listener did not come up. The switch stays on as your saved wish. |

An enabled switch never pretends a listener exists. But note what the failure
message does **not** do: it is one fixed sentence and it never names the cause.
Port bind, Bonjour registration, PTP bind and an unreadable password file all
produce the same line. The specific message goes only to the service log — see
[If the receiver will not start](#if-the-receiver-will-not-start).

If the **Enable AirPlay switch itself is greyed out**, the connected service
does not expose AirPlay settings at all — an older or mismatched service build.
There is no Status row in that state, because the receiver area collapses to the
switch alone.

### Password

Set a password before exposing a receiver on a network you do not fully trust.

Authentication is HomeKit **transient Pair-Setup**, the scheme AirPlay 2 senders
use for a one-off PIN. It is an SRP-6a exchange over the RFC 5054 3072-bit group
with SHA-512. The password you set *is* the PIN the sender is prompted for.

Three consequences are worth knowing:

- **An empty password does not disable authentication.** It falls back to the
  fixed PIN `3939`, a well-known constant and therefore no protection at all.
  Treat "no password" as **open to the LAN**. Saving an empty password clears
  the one you had and leaves you in exactly that state.
- **Transient means transient.** Nothing is persisted. This is not the long-term
  HomeKit pairing that stores a device identity and lets a sender reconnect
  without re-authenticating; every session negotiates again on the control
  connection.
- **An unreadable password file stops the receiver.** If the file exists but
  cannot be read, NetworkAudio refuses to start rather than fall back to the open
  `3939` PIN. A permissions problem on that file therefore presents as a startup
  failure, not as a receiver that quietly lost its protection.

Storage and limits:

- The password is **write-only in the interface**. NetworkAudio reports whether one
  is set, but never returns the value to the app, CLI state snapshots or logs.
- On disk it is a **plaintext file in the configuration folder**
  (see [Paths](Settings-Reference.md#paths)), protected by file permissions only —
  0600 on macOS, a DACL limited to your user, Administrators and SYSTEM on
  Windows. It is not in a keychain or credential store. Anyone who can read that
  folder as you can read the password.
- At most 128 characters, and no control characters.

The Bonjour record carries no password field. Whether a password is required is
advertised only as a status-flag bit (`flags=0x84` versus `flags=0x4`), so the
password itself is never on the wire in discovery.

### Clock (PTP)

AirPlay 2 times playback against a shared PTP (IEEE 802.1AS) clock, so NetworkAudio
binds its PTP sockets **before** it accepts any control connection. If that bind
fails the receiver does not start at all — it is a hard startup dependency, not
a degradation.

The receiver is a PTP *slave* only. It does not implement BMCA, does not send
DelayReq, and does not participate in multicast clock election.

**macOS is special.** The kernel owns UDP 319/320 and will not share them, so
NetworkAudio drives Apple's private CoreMedia 802.1AS clock instead. Those symbols
are resolved at run time, so an OS that does not provide them yields an ordinary
error rather than a failure to launch. That backend imposes the one-sender limit
a second time, independently of the receiver-wide rule in
[Compatibility](#compatibility), and rejects an IPv6 peer as unsupported.

### Where the sound goes

AirPlay input always plays through the receiving machine's real default output.
There is no separate local/peer route and the stream is not exposed as an
NetworkAudio peer source. It is also **not** fed to a bridged third-party audio
bridge or to an NetworkAudio virtual microphone: unlike a peer stream, which can
reach the local output, the bridge and the virtual device independently, AirPlay
audio has exactly one destination.

When AirPlay is the only thing playing, its samples reach the output
amplitude-transparent — only a final `±1` guard clamp is applied, not the
soft-knee curve NetworkAudio uses when several sources are mixed. As soon as a
second local contributor is present, the shared soft-clip protection applies
again.

### Volume

NetworkAudio implements volume-control paths in both directions, using the protocols
each side actually exposes. The reverse request path does not imply that every
sender will reflect the request in its own UI.

- **Sender to receiver:** an AirPlay `SET_PARAMETER` volume value changes the
  receiving machine's **real system output volume**. In this control field,
  `-30..0` is treated as a linear slider coordinate, not as acoustic gain:
  `system_scalar = (clamp(airplay_db, -30, 0) + 30) / 30`. NetworkAudio writes that
  scalar to the current default output and reads back what the endpoint applied.
- **Receiver to sender:** a system scalar or mute change made with system
  controls, hardware keys or another local application is sent to the active
  AirPlay client over classic DACP as
  `/ctrl-int/1/setproperty?dmcp.device-volume=...`. This direction requires the
  sender to advertise a usable DACP control endpoint, provide a current
  `Active-Remote` credential, and consume that property. An unmuted scalar is
  encoded as `airplay_db = -30 + 30 * clamp(system_scalar, 0, 1)`.

`-144` is the AirPlay mute value, and the two directions treat it differently —
this is deliberate, not an inconsistency:

- A **sender-originated** `-144` is native Music's visible zero-percent endpoint,
  not merely a mute button. NetworkAudio moves the system slider to zero *and* mutes,
  and reports failure if the slider did not actually reach zero. Sender 0% must
  not leave a 50% system slider behind.
- A **receiver-originated** mute keeps the local slider where it was, so an
  ordinary local mute/unmute cycle restores the previous position.

Unmuted scalar `0` is encoded as `-30` and stays distinct from mute.

**If the default output has no writable volume, neither direction works.** An
aggregate or multi-output device created in macOS Audio MIDI Setup is the usual
case. The sender's volume command then has no audible effect, and once one has
actually failed the Status row adds *the receiver is running with a warning*.
Audio itself is unaffected. There is deliberately **no**
software-gain fallback here: AirPlay PCM is kept full scale, and scaling the
samples would attenuate twice. Select a real output device as the default to
regain volume control. (The NetworkAudio **peer** link does have a software-gain
fallback for the same situation — see [Volume](Volume.md#volume-in-each-mode).)

The PCM stays full scale in all cases. NetworkAudio does not multiply received
samples by the AirPlay volume.

This direct slider-position mapping is deliberately different from the contract
used between NetworkAudio peers. The AirPlay control field must not be converted
through an endpoint's native dB taper: doing so can make client 0% correspond to
roughly receiver 10% and collapse the receiver's lowest range into mute.

The sender remains authoritative at session startup: NetworkAudio waits for the
sender's first volume parameter before enabling reverse updates, rather than
overwriting the sender with a stale local value. Native changes caused by that
sender write are recognised and not reflected straight back, preventing a
DACP/RTSP feedback loop. `Active-Remote` is held only in memory for the active
session; it is neither persisted nor exposed through local IPC.

A successful DACP HTTP response is recorded only as **request accepted** or
**request delivered**. A 2xx response does not prove the sender changed its
slider, and must never be reported as "UI synchronised" without separately
observing the sender's UI or its effective volume.

### If the receiver will not start

The Status row tells you to check the service log and stops there. Two log files
live in the configuration folder ([Paths](Settings-Reference.md#paths)):

| File | Written by | Contents |
|---|---|---|
| `daemon.log` | the background service | AirPlay startup and volume-sync failures |
| `app.log` | the app window | app-side problems |

Both roll over to `.log.1` once they pass 1 MB — `daemon.log` only at service
start, since a running service holds it open. Startup failure messages in
`daemon.log` are currently Chinese-only regardless of your interface language.

Things to check, in the order they can fail:

1. **PTP bind**, which happens before anything else. Another AirPlay-receiving
   process holding the clock is the usual cause on macOS — the built-in AirPlay
   Receiver counts.
2. **Control port bind.** NetworkAudio reuses the port it recorded last time and
   quietly moves to a fresh one if that is taken, so this rarely surfaces; it
   fails only when no port can be bound at all.
3. **Bonjour registration.** If the service cannot be advertised, NetworkAudio stops
   the listener it had already started rather than run unadvertised. See
   [Platform Notes](Platform-Notes.md) for the macOS Local Network permission.
4. **Password file.** A file that exists but cannot be read stops the receiver
   on purpose. See [Password](#password).

Toggling Enable AirPlay off and on re-runs the whole startup sequence.

### Observed sender behaviour and range regression

> These measurements were taken on 2026-08-12 against the build under test at
> the time — an earlier RAOP-based receiver that no longer exists in the source.
> The volume contract they describe is unchanged and still current, but the
> numbers themselves have **never** been re-taken against the AirPlay 2 stack,
> and never against a released 1.0.10 installer. They are history, not acceptance
> evidence.

A real macOS system AirPlay client sent audio to NetworkAudio on `30-win`; this was
not a protocol simulator. After a 12-second AirPlay warm-up, a 997 Hz test
produced 720,480 samples over 15.01 seconds from the receiver's real WASAPI
loopback, with RMS `0.0035279116055489845` and SNR `44.76189041137695 dB`. Those
audio-path results remain valid, but volume percentages recorded from the former
native-dB conversion are obsolete.

The same macOS system client was then re-run against the corrected mapping.
Client 1%, 5% and 10% read back on Windows as `0.009999976`, `0.05000001` and
`0.10000001`, all unmuted; 50% and 100% read back as `0.5` and `1.0`. This
directly covers the low-end regression rather than extrapolating from a
mid-range point.

The reverse path was exercised on the same Windows build. Receiver scalar 0.01,
0.05, 0.10 and 0.50 produced DACP requests `-29.7`, `-28.5`, `-27` and `-15`.
Muting at scalar 0.50 sent `-144` while read-back retained scalar 0.50; unmuting
sent `-15`. Unmuted scalar 0 sent `-30`, not `-144`. Disconnecting left the
session list empty.

Those DACP results prove the receiver emitted and delivered the corrected
control values, not that every sender adopted them. macOS 26 did not reflect
them in its visible Control Center slider. The user's iOS device previously
confirmed the reverse direction is consumed, but the corrected numeric ladder
still needs a new iOS re-test. A DACP 2xx or internal notification alone is
transport evidence only.

---

## Compatibility

This release advertises `_airplay._tcp` only, and both AirPlay 2 audio paths are
implemented behind one identity and one listener:

| Path | Transport | Format |
|---|---|---|
| **Realtime** (stream type 96) | ALAC over UDP | 44.1 kHz stereo 16-bit, 352 frames per packet. This is the path macOS system-wide output uses. |
| **Buffered** (stream type 103) | AAC-LC over a peer-restricted TCP connection | 44.1 kHz stereo, 1024 samples per frame. This is the path Music-style senders use. |

The advertised profile is deliberately narrow: the buffered path accepts exactly
one codec tuple and no channel-layout or codec fallbacks. A sender that
negotiates anything else is refused rather than connected and left silent.

Two limits apply on **every** platform, not just macOS:

- **One sender at a time.** NetworkAudio owns a single local output mix, so a second
  concurrent sender is refused with RTSP `453 Not Enough Bandwidth`. On macOS the
  private clock backend enforces the same limit again at the PTP layer.
- **IPv4 only.** The control listener binds an IPv4 wildcard address, so an IPv6
  sender cannot reach the receiver at all.

Not implemented, and **not planned** as part of this receiver — these are
will-not-do, not not-yet:

- video and screen mirroring;
- multi-room / grouped playback (`acl=0, gcgl=0, igl=0`);
- persistent HomeKit pairing.

---

## Network notes

- Bonjour discovery uses UDP 5353. The audio listener uses the TCP port shown in
  the Status row.
- **The control port is durable.** NetworkAudio picks a free port on first start,
  records it in the configuration folder, and reuses it on every later start, so
  a firewall rule for it keeps working. If that saved port is taken by something
  else at startup, NetworkAudio picks a new one and records that instead — a stale
  rule then stops matching, and senders will discover the receiver but fail to
  connect. Re-check the port in the Status row after such a change.
- On Windows, that listener port must be allowed through the inbound firewall
  for the sender's network scope.
- On macOS, see [Platform Notes](Platform-Notes.md) for the Local Network
  permission. The reverse volume path additionally browses `_dacp._tcp` and
  dials the sender, so it is outbound traffic, not just an inbound listener.

### Feedback loops

AirPlay always plays through this machine's real output, so mirroring that same
output back to the sender can close a loop. This is narrower than it sounds:

| Capture backend | Excludes NetworkAudio's own playback? |
|---|---|
| macOS Core Audio process tap | Yes |
| macOS ScreenCaptureKit | Yes |
| Windows process loopback | Yes |
| Windows **device loopback** | **No** |

Only Windows device loopback can capture NetworkAudio's own AirPlay playback and
feed it back. When NetworkAudio detects that combination it writes **one line to
`daemon.log`, once per service run**. There is no in-app warning and no live
indicator — do not expect the interface to tell you.

---

## Streams

The **Streams** card lists every active sender. Each row shows album artwork
when the sender supplies it, the track title, a protocol tag, a **Playing** or
**Paused** tag, artist and album, the sender address, sample rate and channel
count, and how long it has been connected. When nothing is connected the card
reads *No active streams*.

Bonjour visibility or an RTSP connection alone is not proof of playback; a real
test must also observe decoded audio at the selected destination.

---

## Planned protocols

Google Cast, DLNA/UPnP and raw RTSP appear in a **Coming Soon** card, tagged
**Planned**. They are names under consideration, not disabled features or
release promises. They have no switches until an implementation and its security
model exist.
