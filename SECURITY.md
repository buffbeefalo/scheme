# Private access to Scheme

<a id="who-can-use-the-dashboard"></a>

## Who can use the terminal

A Scheme Shell runs as the user who started it. A viewer who can type into that Shell can read or change anything that account can access. An agent launched there also has the access its own permission settings allow. Use a personal host and grant access only to trusted devices. Scheme relies on the private transport for authentication. [First Shell, v2.0.0 candidate](docs/public-media/evidence.md#first-shell) · [Tagged host-account and connection checks](docs/public-media/evidence.md#private-access)

<a id="connection-protections"></a>

## How to reach it privately

Keep the server bound to loopback. Use the address the launcher prints on the host. From another device, use an authenticated SSH tunnel with a local-only listener or **Tailscale Serve** restricted to your trusted tailnet devices. SSH encrypts the tunnel. Serve provides private HTTPS. A configured address still needs a connection test from the viewer. [Desktop SSH instructions](INSTALL-DESKTOP.md#alternative-connection-with-ssh) · [Private connection guide](INSTALL-REMOTE.md)

Keep public proxies, router port forwards and Tailscale Funnel away from this service. A local proxy can pass its own authority to everyone behind it. Scheme checks the request host, local socket and origin on terminal operations. A detected Funnel or persistently unreadable exposure check holds access. If it holds, inspect the private route and retry the doctor before starting a session. [Origin and exposure checks on the Linux rehearsal](docs/public-media/evidence.md#private-access)

<a id="data-and-transport"></a>

## Where data goes

| Action | Destination and boundary |
| --- | --- |
| Type into Shell | The command runs with the host account’s permissions. Output travels to the connected viewer. The first-Shell trial ran with loopback only and no agent. Commands you choose can still use the network. [First Shell](docs/public-media/evidence.md#first-shell) |
| Upload a file | Scheme writes the original bytes under `.cc-uploads` in the session project. Treat uploads as unscanned. The project boundary applies to Scheme’s file routes. A shell command still has the account’s file access. [Project file checks](test/fsjail.test.js) · [Tagged upload description](CAPABILITIES.md#uploads-and-browser-links) |
| Use Claude Code or Codex | Install and sign in on the host. Prompts, files or tool results shared with that provider follow its account settings, retention policy and charges. A private browser tunnel protects the viewer-to-host path. [Host agent setup, v1.1.1](INSTALL-HOST.md#6-add-an-ai-tool-optional) |
| Use a local model | Install Claude Code and Ollama and download a compatible model that fits the host. The wrapper uses a separate local configuration, clears inherited provider-key settings and checks the local endpoint/model. Model downloads and tools can use a network. No paid turn or model inference was tested here. [Local-wrapper checks, Linux rehearsal](docs/public-media/evidence.md#private-access) |
| Save notes or close a browser | Scheme keeps its registry, notes and audit data on the host. Agents keep their own history and credentials. A browser draft can be local to its tab. Back up project files, uploads and relevant host data before changing installations. [Where settings live](CONFIGURATION.md#where-your-data-stays) |

If a viewer is lost, revoke its SSH or tailnet access, review the sessions it could reach and rotate any exposed credentials with the issuing provider. Keep host and agent permissions as narrow as your work allows.

<a id="reporting"></a>

## Report a security issue

Use GitHub’s private vulnerability reporting to send the maintainers a description of the problem, the Scheme release concerned and the smallest example that shows the impact. Use fictional paths and names. Keep credentials, private transcripts and working access addresses out of the report. [Report a vulnerability privately](https://github.com/buffbeefalo/scheme/security/advisories/new)

If GitHub asks you to sign in, return to the private form after signing in. If the form is unavailable, keep the finding private. For an ordinary setup problem, use the public bug form after removing private details. [Report a problem](https://github.com/buffbeefalo/scheme/issues/new?template=bug_report.yml)
