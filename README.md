<div align="center">

<img src="assets/logo.png" alt="" width="96">

# NetworkAudio

**Share audio devices between machines on a local network.**

[![build](https://img.shields.io/github/actions/workflow/status/GambleGuy/NetworkAudio/build.yml?branch=main&style=flat-square)](https://github.com/GambleGuy/NetworkAudio/actions/workflows/build.yml)
[![release](https://img.shields.io/github/v/release/GambleGuy/NetworkAudio?style=flat-square)](https://github.com/GambleGuy/NetworkAudio/releases)
[![license](https://img.shields.io/badge/license-Apache--2.0-blue?style=flat-square)](LICENSE)
![platform](https://img.shields.io/badge/platform-macOS%20%7C%20Windows-lightgrey?style=flat-square)

</div>

This is a modified version of [AudioHub](https://github.com/Tularity/AudioHub) by
Tularity, licensed under Apache License 2.0. Changes: Share-mode input pin with
re-acquire, Mode A preference persistence, Mac sleep guard while streaming, and
an in-app update check against this repository's releases. The original
licence and notices remain in `LICENSE` and `NOTICE.md`. The app is now called
NetworkAudio with identifier `com.gambleguy.networkaudio`; the background
service, drivers and data folder keep the original AudioHub names for
compatibility.

Pair two computers and each can use the other's default microphone and default
speaker as if they were its own. No cloud, no relay, no NAT traversal — the two
machines talk directly over your own network or not at all.

Two decisions shape everything else:

- **No device enumeration.** NetworkAudio shares "the other machine's *default* input
  and *default* output". It never shows you a list of the peer's sound cards.
- **It will never ask you to switch your system output to a virtual device.** The
  usual loopback-driver workaround costs you your own monitoring. System audio
  capture here is a side tap; your output device and its volume stay as you left
  them.

## Install

Download the installer for your platform from
[Releases](https://github.com/GambleGuy/NetworkAudio/releases).

> **These builds are not signed for distribution.** The macOS disk image is
> ad-hoc signed and not notarised; the Windows installer is unsigned and carries
> an unsigned driver. Both operating systems will block them on first launch, and
> getting past that is a security decision you are making yourself. The
> [help pages](https://github.com/GambleGuy/NetworkAudio/tree/main/wiki) walks through it per platform.

## Documentation

Everything about how it works — the three operating modes, the transport tiers,
latency, audio quality, volume, discovery and pairing, per-platform behaviour —
lives in the **[help pages](https://github.com/GambleGuy/NetworkAudio/tree/main/wiki)**, whose source is in [`wiki/`](wiki).

## Building

Requires **Rust** (stable), **Node 18+** and **Python 3**. The macOS app bundle
can only be built on macOS.

```sh
cargo build --release        # service + CLI -> target/release/audiohub
zsh scripts/build-app.sh     # macOS: .app -> .pkg -> .dmg
pwsh scripts/build-windows-installer.ps1   # Windows: NSIS installer
```

The default build is ad-hoc signed on macOS and unsigned on Windows. A
distributable macOS build additionally needs Developer ID Application and
Developer ID Installer identities plus a notary profile, and fails closed
without them.

## License

Licensed under the [Apache License 2.0](LICENSE).

The AirPlay compatibility path includes separately identified Apple-derived
material, including a widely leaked AirPort Express RSA private key. That asset
is not AudioHub-authored Apache-2.0 source, clean-room material, an Apple
license, or MFi approval. Read [NOTICE.md](NOTICE.md) and
`core/audiohub-airplay/PROVENANCE.md` before redistributing anything built here.

## Contributing

Single-author project; there is no contribution process yet. Issues describing a
reproducible problem are welcome — say which platform and which mode, and
include the output of `audiohub ctl status`.
