# Code signing policy

Free code signing provided by [SignPath.io](https://about.signpath.io),
certificate by [SignPath Foundation](https://signpath.org).

## What is signed

The Windows installers attached to each
[GitHub Release](https://github.com/yusney/notes/releases): the NSIS installer
(`Notes_<version>_x64-setup.exe`) and the MSI package
(`Notes_<version>_x64_en-US.msi`).

Both are built from this repository by the
[`release.yml`](.github/workflows/release.yml) workflow on GitHub-hosted
runners, and signed by its `sign-windows` job. Nothing built outside that
workflow is signed.

## Team roles

| Role | Members |
|---|---|
| Committers and reviewers | [yusney](https://github.com/yusney) |
| Approvers | [yusney](https://github.com/yusney) |

Every signing request is approved by hand in SignPath before the certificate
is used.

## Privacy policy

Notes connects only to the Notes API server it was built for
(`notes-api.donduque.dev` in the official builds), to sign you in, sync your
notes and check whether a new version exists. When you choose to sign in with
an external account, it opens that provider's sign-in page. The program does
not send information to any other networked system unless you ask it to.
