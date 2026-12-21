# Licenses and Attribution

NetworkAudio is a modified version of [AudioHub](https://github.com/Tularity/AudioHub)
by Tularity, licensed under the Apache License 2.0. The original licence and
notices remain in the repository and are bundled with the app:

| File | What it is |
|---|---|
| `LICENSE` | Apache License 2.0 |
| `NOTICE.md` | third-party and interoperability notices, each item separately identified |
| `THIRD-PARTY-LICENSES.html` | generated dependency licence report |

After installation they sit in a `licenses` folder inside the bundle on macOS
(`/Applications/NetworkAudio.app/Contents/Resources/licenses/`) and beside the
executables on Windows (`C:\\Program Files\\NetworkAudio\\licenses\\`).

## What the licence covers

Apache License 2.0 covers the original AudioHub source: the app, the audio
service, the CLI, both drivers, and the AirPlay protocol engine's own Rust code.
It does not cover the Apple-derived interoperability material described in
`NOTICE.md`.

The AirPlay compatibility path includes separately identified Apple-derived
material, including a widely leaked AirPort Express RSA private key and FairPlay
compatibility records copied from shairport-sync. Read `NOTICE.md` and
`core/audiohub-airplay/PROVENANCE.md` before redistributing anything built here.
`core/audiohub-airplay/PROVENANCE.md` explains why the AirPlay receiver is not
clean-room and records the upstream projects (including shairport-sync) whose
notices apply.

## Changes in NetworkAudio

NetworkAudio adds a Share-mode input pin with re-acquire, Mode A preference
persistence, a Mac sleep guard while streaming, an in-app update check against
[this repository's releases](https://github.com/GambleGuy/NetworkAudio/releases),
and the NetworkAudio app identity and icon. Internal service, driver and data
folder names keep the original AudioHub names for compatibility.

## Related

- [`NOTICE.md` in the repository](https://github.com/GambleGuy/NetworkAudio/blob/main/NOTICE.md)
- [`LICENSE` in the repository](https://github.com/GambleGuy/NetworkAudio/blob/main/LICENSE)
- [Share Protocols](Share-Protocols.md#airplay)
- [Versions and Compatibility](Versions-and-Compatibility.md)
