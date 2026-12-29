# Contributing to Cari

Use a feature branch and a pull request. Keep the repository private until its
owner explicitly authorizes publication; do not create a public release.

All Cari implementation and assets must be original or have a documented compatible
license. Aeri's public screenshots can inform general visual direction, but do not
copy, fork, port or vendor its implementation or assets. Do not use its lyrics API.

Run the commands in README. Add tests for changed behavior. Maintain honest
source status: fixture success is not live playback success, and an HTTP 200 does
not prove that audio progressed. The Windows smoke test captures both elapsed media
time and the real application window.

Do not add tokens to the app, remove DRM, bypass a service's login restrictions,
or promise ad-free third-party playback. Use established libraries for secure
networking and any future signed updater. Production updates must continue to
come only from `Teiaogins/cari` official GitHub releases.
