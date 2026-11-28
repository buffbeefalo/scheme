# Scheme

**Your machine, within reach.** A self-hosted dashboard and browser terminal for Claude Code, Codex and local models.

[![Tests](https://github.com/buffbeefalo/scheme/actions/workflows/tests.yml/badge.svg?branch=main)](https://github.com/buffbeefalo/scheme/actions/workflows/tests.yml) [![Latest release](docs/badges/release.svg)](https://github.com/buffbeefalo/scheme/releases/latest) [![MIT licence](docs/badges/licence.svg)](LICENSE)

<a href="https://buffbeefalo.github.io/scheme/"><picture>
  <source media="(prefers-reduced-motion: no-preference)" type="image/webp" srcset="site/front/media/scheme-loop.webp">
  <img src="site/front/media/scheme-still.png" width="1152" alt="This computer is at 54 °C and 36% CPU. Garden ledger is waiting on its orbit.">
</picture></a>

Scheme runs on your own Linux computer and opens in any browser. One page shows the computer's temperature, CPU and memory, every coding session that is running, and the one waiting for your answer. Open a real shell, Claude Code, Codex or a local model in the same browser, then pick that session up again from a laptop or a phone.

- **Watch your machine.** Temperature, CPU, memory and your sessions on one page, with the session that needs you first.
- **Code from any browser.** Each terminal lives in tmux on the host, so it keeps running when you close the tab, restart Scheme or switch devices.
- **Keep it private.** By default Scheme listens on 127.0.0.1 only. Reach it from another device over SSH or your own private network. Scheme itself needs no account or cloud service.

**[Try the sample in your browser](https://buffbeefalo.github.io/scheme/sample/index.html)** · [Install from ZIP](#first-installation-from-a-zip) · [Ask a question](https://github.com/buffbeefalo/scheme/discussions/categories/q-a) · [Report a problem](https://github.com/buffbeefalo/scheme/issues/new/choose)

**Anyone who can operate the terminal has your host account's access to files and commands.** [Who can use the terminal](SECURITY.md#who-can-use-the-terminal) · [Tool requirements](INSTALL-HOST.md#6-add-an-ai-tool-optional)

<details>
<summary>How the pictures were made</summary>

The pictures and recording show one scripted, fictional sample in Chromium: a laptop answers **Garden ledger**, then a phone reopens the same session and finds the same **last-tray** result. [Laptop step](docs/public-media/desktop.png) · [Phone step](docs/public-media/phone.png) · [Recording](docs/public-media/handoff.webm) · [Transcript](docs/public-media/transcript.md) · [English captions](docs/public-media/handoff.vtt) · [Capture conditions](docs/public-media/evidence.md#sample-camera) · [Earlier first Shell and second-browser trial](docs/public-media/evidence.md#first-shell)

From the extracted ZIP, open [the front page](site/front/index.html) on your computer and choose **Try the sample**. The same fictional exercise works from disk. [Sample entry and file list](site/sample/files.json)

</details>

## Open a real Shell

On a **prepared Linux host**, use the folder containing `bin` and `server.js`. It needs Node.js 22 or later, tmux 3.x, a compatible `script` and a shell. Git is optional for the ZIP path. No agent or provider account is needed for this check. [Package requirement](package.json) · [First Shell, prepared Linux](docs/public-media/evidence.md#first-shell)

```sh
chmod +x bin/scheme bin/scheme-doctor
bin/scheme-doctor && bin/scheme
```

1. Leave the launcher running. On **that host**, open the loopback address it prints. In the new interface, open **Terminal**, then **Open first Shell**. The direct address on the same origin is `/next/terminal`. In classic, select **＋ New**, name the session **Garden ledger**, choose **Shell** and start it.
2. Click in the terminal and enter `printf '%s%s\n' 'last-' 'tray'`. Wait for **last-tray** on a line of its own. Seeing the command you typed is only the first half of the check.
3. Close that browser. On another privately connected viewer, go to **Terminal** and choose **Open Shell** beside the existing session in the new interface, or select its tab in classic. Read **last-tray**, then enter `printf '%s%s\n' 'screen-' 'two'` and look for **screen-two**. The new interface’s first session is named **Shell**. [Two independent browser contexts on one Linux host](docs/public-media/evidence.md#first-shell) · [Set up the private connection](INSTALL-REMOTE.md)

<!-- story-entry -->
Scheme 2.0.0 opens on Now. Choose Terminal, then Open first Shell. Open **Terminal**, then **Open first Shell**. Choose **Settings**, then **Previous interface** to return to classic.
<!-- /story-entry -->

## First installation from a ZIP

[Compare the ZIP checksum on Linux, macOS or Windows](INSTALL-HOST.md#compare-the-zip-checksum).

1. Choose the **computer that will run the work**. A Windows laptop used only as a viewer can skip the host installation. For a Linux host, check `node --version`, `tmux -V` and `script --version`. The Ubuntu/Debian instructions explain how to install missing tools. [Host prerequisites](INSTALL-HOST.md#1-open-terminal-and-install-the-basics)
2. Obtain the reviewed versioned ZIP and its matching SHA-256 from the person supplying the release. Compare the digest of the local ZIP with that value. Extract into a new folder and open a terminal **inside the folder that contains `bin/scheme-doctor`**. Folder names may vary. Use the distribution location supplied with your reviewed copy.
3. Run the two lines above. If the doctor cannot be found, open the folder one level deeper if needed and try again. If it reports a required tool missing or a Shell held, resolve the reason it gives and run it again. An unavailable optional agent can wait. Then perform the first-Shell check above. [Wrong-folder recovery and doctor output](docs/public-media/evidence.md#first-shell)

<!-- story-time -->
**What the clock measured.** In the earlier 2.0.0 rehearsal, from a ZIP already on disk to returned Shell output, the prepared path took **2.908 s** and the first-install path **3.454 s**. Each was one automated walk on a prepared arm64 Linux host in a fresh 8 GiB guest. A second browser took another **0.712 s** and **0.729 s**, respectively, through its second returned phrase. Human reading and typing, prerequisite installation, download, private-network setup and a physical second device were unmeasured. [First Shell, v2.0.0 candidate](docs/public-media/evidence.md#first-shell)
<!-- /story-time -->

## Where it was tried

| Host or viewer | Evidence on 28 November 2026 |
| --- | --- |
| Linux arm64 host | Two clean, no-agent Shell walks on physical arm64 Linux hardware using isolated 8 GiB guests and a local browser. The historical Ubuntu 24.04 ARM64 setup and SSH viewer are recorded separately. [First Shell](docs/public-media/evidence.md#first-shell) · [Historical host record](CAPABILITIES.md#validation-for-v110) |
| Desktop and phone layouts | 1440 × 900 fine pointer and 384 × 832 coarse pointer in Chromium, using the fictional sample. The phone is emulated. [Sample camera](docs/public-media/evidence.md#sample-camera) |
| Windows laptop as viewer | Browser plus a private SSH tunnel or restricted Tailscale connection. Windows zoom, selection and tunnel launch await a Windows device. [Desktop guide](INSTALL-DESKTOP.md) |
| Mac or WSL2 as host | Setup instructions only. Native Mac terminal, resize and login service, and WSL2 startup and reach have not been verified here. Native Windows hosting is outside the host guide. [Other host systems](INSTALL-HOST.md#other-host-systems) |
| Physical phone or Fold | Private connection, real keyboard input, folded/unfolded hand-back and travel time are unmeasured. [Device checklist](COMPARE-FAQ.md#physical-device-checklist) |

## Choose your tool

A plain **Shell** can run the test offline. **Claude Code** or **Codex** needs its CLI and your provider credentials on the host. **Local model** needs Claude Code, Ollama running locally and a compatible downloaded model that fits. Downloads, cloud prompts and tools that use the network have separate data paths. [Agent requirements in the v1.1.1 host guide](INSTALL-HOST.md#6-add-an-ai-tool-optional) · [Data and uploads](SECURITY.md#where-data-goes)

If SSH and tmux already give you the terminal you want, start there. For phone clients, provider apps and browser alternatives, compare the job, setup and account requirements. [Comparison and FAQ](COMPARE-FAQ.md) · [Report the first failed step](COMPARE-FAQ.md#report-the-first-failed-step) · [Changes](CHANGELOG.md)

[Licenses for the bundled terminal and add-ons](THIRD-PARTY-NOTICES.md)
