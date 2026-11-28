# What the trial proves

## First Shell

<!-- story-proof -->
**First Shell from a local ZIP · 28 November 2026.** v2.0.0 candidate, Linux arm64, Node v22.22.1, tmux 3.4, script from util-linux 2.39.3, Chromium 148.0.7778.0. Each run had its own empty home, 8 GiB memory limit and 0 swap bytes. Loopback was the only network interface. Local timing ZIP SHA-256 `6787821aefc4d4d1f194cc4132efc50993cf08a64c12a623d214778f44da8a4e`. This identifies the timed input, before this write-up was added.

| One run per path | ZIP through first returned line | Extracted folder through first returned line | Second browser through its returned line |
| --- | --- | --- | --- |
| Prepared, session **Shell** | 2.908 s | 2.850 s | 0.712 s |
| Beginner, session **Shell** | 3.454 s | 3.394 s | 0.729 s |
<!-- /story-proof -->

**Endpoint of the clock.** The browser typed a command whose input contained `last-` and `tray` separately. The timer stopped when their joined text arrived in binary terminal output for that Shell. After closing the first browser, a fresh browser context selected the session by name, verified its identity, read the first result and typed a second command that returned **screen-two**. This check included browser and launcher startup. [Measured paths](../../README.md#open-a-real-shell)

The wrong-folder diagnostic was exercised separately. Running the doctor from an empty folder reported a missing file. Running it from the extracted folder succeeded. Private networking, a novice’s time, prerequisite installation, download and a physical handoff each remain unmeasured. [Host setup](../../INSTALL-HOST.md#1-open-terminal-and-install-the-basics)

## Sample camera

<!-- story-camera -->
**Garden ledger camera · 28 November 2026.** The fictional sample for the v2.0.0 candidate ran under a repository subpath in Chromium 148.0.7778.0, with reduced motion. The 1440 × 900 desktop used a fine pointer. The 384 × 832 phone used a coarse pointer. Both crops contain the visible fictional label, Garden ledger and last-tray. The captioned recording is 11.24 s (281 decoded frames). Sample SHA-256 `b994b9df070d2b6f06524c8d072e6eae6fa77559aa9fded51e0d9b89593546f1` covers all 30 files. These captures were checked against this candidate’s static files.
<!-- /story-camera -->

The stills are cropped from actual browser frames. The clip follows the wide desktop browser continuously through **Run sample check**, **Leave this screen**, **Open on phone** and **Open Garden ledger**. The English captions occupy a band below the original image. The sample ships its own fixed data and uses its own browser storage. Its camera read only static files. [File list](../../site/sample/files.json) · [English captions](handoff.vtt) · [Transcript](transcript.md)

The recordings and transcript were made for Scheme under its existing MIT licence. The sample uses Instrument Serif, Instrument Sans and IBM Plex Mono. Their notices and the SIL Open Font License travel with the sample. The caption band renders DejaVu Sans as pixels. [Scheme licence](../../LICENSE) · [Font notices](../../site/sample/next/ui/fonts/OFL.txt)

## Private access

**Origin, project files and local model** are named offline checks. On the v1.1.1-based Linux rehearsal, 24 checks passed across the three files cited here. They covered request origin and loopback access, file-route boundaries and the local wrapper with controlled inputs. This evidence does not establish a remote device connection, a paid response or an inference run on the candidate. [Origin tests](../../test/originguard.test.js) · [Project file tests](../../test/fsjail.test.js) · [Local wrapper tests](../../test/claude-local.test.js)

**Host requirements and agent choices** come from the installed launcher, package metadata and the host guide. The measured Shell ran offline without a model. The host guide describes how to set up Claude Code, Codex or Ollama. Provider accounts and billed turns were outside the rehearsal. [Package](../../package.json) · [Host agent instructions](../../INSTALL-HOST.md#6-add-an-ai-tool-optional) · [Local wrapper](../../bin/claude-local)

## Earlier films

The original narrated films belong to **v1.1.0**. The **v1.1.1** silent previews have a separate manifest. On 27 November 2026, the three locally retained MP4s, three English caption files and three transcripts matched the original manifest’s byte counts and SHA-256 values. The source archive includes captions, transcripts and manifests. Full MP4s are separate release assets. Online availability was unmeasured. [Original film manifest](../../site/media-manifest.json) · [Later preview manifest](../../site/preview-manifest.json)

| Earlier film | Length in the manifest | Read or use captions offline |
| --- | --- | --- |
| Introduction | 1:28 | [Introduction transcript](../../site/transcripts/product-transcript.md) · [Captions](../../site/captions/scheme-product.vtt) |
| Capabilities tour | 4:25 | [Tour transcript](../../site/transcripts/capabilities-transcript.md) · [Captions](../../site/captions/scheme-capabilities.vtt) |
| Setup walkthrough | 8:24 | [Setup transcript](../../site/transcripts/setup-transcript.md) · [Captions](../../site/captions/scheme-setup.vtt) |
