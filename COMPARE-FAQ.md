# Which tool fits your session?

Choose by the work you want to pick up on the second screen. The comparison below uses first-party descriptions recorded **26 November 2026**. Prices are the offers observed that day, in the stated currency or storefront. The alternatives were documented, not installed in this rehearsal. Scheme’s own result comes from two clean Linux Shell walks. [Scheme’s measured trial](docs/public-media/evidence.md#first-shell)

## If you already use a terminal

| Choose this for… | Minimum setup and what you gain | Cost, account and limit at the evidence date |
| --- | --- | --- |
| **SSH + tmux** to return to a familiar command line | An SSH server and account on the awake host, tmux there, and an SSH client on each viewer. Attach to the session you already know. | tmux has an ISC licence. Existing SSH access can be enough. You manage keys and session selection. A reboot ends the running processes. [tmux upstream, 26 Nov](https://github.com/tmux/tmux/blob/c5eadc69aa28b6bf1e5b9ba93330cd10b625cf88/.github/README.md) |
| **ttyd** to put one chosen command in a browser | Install the host binary, choose a command and arrange private access. Point it at tmux if you want a later attachment. | MIT. You supply the host and access policy. The command determines what the browser can do. [ttyd upstream, 26 Nov](https://github.com/tsl0922/ttyd) |
| **Scheme** to find your named Shell or an installed coding tool in one browser list | Node 22+, tmux, compatible `script` and a shell on the working computer. A viewer uses a browser over your private connection. | The first Shell used no agent account. Optional providers have their own plans. Anyone who controls that Shell acts as the host user. [Two browser walks, v2.0.0 candidate](docs/public-media/evidence.md#first-shell) · [Access boundary](SECURITY.md) |

## If you want to steer a coding agent

| Choose this for… | Minimum setup and what you gain | Cost, account and limit at the evidence date |
| --- | --- | --- |
| **Claude Code Remote Control** to approve a local Claude session in Claude’s app or browser | Start Remote Control in a trusted project on an awake host. Anthropic relays the conversation. Claude on the web also offers a separate hosted workflow. | An eligible Claude subscription and sign-in are required for Remote Control. An API key alone does not unlock it. US Pro was $20/month. [Remote Control](https://code.claude.com/docs/en/remote-control) · [Cloud](https://code.claude.com/docs/en/claude-code-on-the-web) · [Pricing, 26 Nov](https://claude.com/pricing) |
| **Codex Remote** to approve a Codex thread or inspect a diff in ChatGPT on a phone | Pair the supported Mac or Windows desktop app and mobile app in the same account/workspace. The desktop app can also use an SSH project. Codex Cloud places work in a separate environment. | Local Codex was available across ChatGPT plans. The cited guide excluded Free and Go from Cloud. US Plus was $20/month. Pairing support depends on the app and rollout. [Remote connections](https://learn.chatgpt.com/docs/remote-connections) · [Cloud eligibility](https://help.openai.com/en/articles/11369540-using-codex-with-your-chatgpt-plan) · [Plus, 26 Nov](https://help.openai.com/en/articles/6950777-what-is-chatgpt-plus) |
| **Codeman** for a grid of agent terminals and attention notifications | Install the host service and your coding tools. It offers tmux terminals locally, over SSH or in containers, along with QR access and replay. | Free MIT self-hosting. Provider use is separate. Device notifications and remote reach require their own setup. [Installation](https://getcodeman.com/docs/installation) · [Upstream, 26 Nov](https://github.com/Ark0N/Codeman) |
| **termhub** for project terminals spread across machines | Deploy its server and database with Compose, connect hosts by SSH or machine agent, then use its action inbox or phone dictation. | MIT source from engenhariainversa. A separate subscription price was unconfirmed. Plan for PostgreSQL and the remote host connections. [Product](https://termhub.dev/) · [Deployment, 26 Nov](https://github.com/engenhariainversa/termhub) |
| **CloudCLI** for Git, files and chat in a mobile browser | Run its npm launcher on a host with the coding tools you use, or select a managed container. The editor and file explorer sit beside the conversation. | Free AGPL self-hosting. Managed service started at €7/month. Agent accounts and the managed environment are separate choices. [Editions](https://cloudcli.ai/open-source) · [Pricing, 26 Nov](https://cloudcli.ai/#pricing) |
| **T3 Code** for reviewing changes across worktrees | Connect its desktop server and signed-in agents to a browser or phone companion over your LAN, tailnet or T3 Connect. | MIT, bring your provider. T3 Connect offered three hosts free. The documented unit of continuity is a thread/worktree. [Project FAQ, 26 Nov](https://github.com/pingdotgg/t3code/blob/main/docs/user/faq.md) |

## If the phone is your main screen

| Choose this for… | Minimum setup and what you gain | Cost, account and limit at the evidence date |
| --- | --- | --- |
| **PocketShell** to attach a phone browser to an existing tmux session | Install Big-Pony’s host binary, allow a private path and pair the device. It can attach to sessions started outside the app. | Apache-2.0 self-hosted. Optional connectivity has separate terms. Push requires supported hooks and permissions. [PocketShell, 26 Nov](https://github.com/Big-Pony/pocketshell) |
| **Happy** for structured agent conversations and approvals with collaborators | Pair its desktop and native mobile clients through the documented encrypted relay. The older CLI remains in maintenance mode. | Free/open-source client, with provider and hosting costs separate. Check which generation of client the instructions cover. [Mobile](https://happy.engineering/mobile-app/) · [CLI status, 26 Nov](https://happy.engineering/docs/) |
| **HAPI** to switch between a local agent CLI and a phone | Run its hub and pair by QR. Use the web app or its native phone app. | AGPL. The web app was free and the US iOS listing was $9.90. Android pricing was unconfirmed. [Hub](https://hapi.run/) · [US store, 26 Nov](https://apps.apple.com/us/app/id6805699104) |
| **Happier** to share agent profiles and connect multiple workstations | Install its clients, attach the workstations and choose an open/self-hosted server. It supports several providers. | MIT source. Hosted fees were unconfirmed. This is a separate project from Happy and HAPI. [Happier upstream, 26 Nov](https://github.com/happier-dev/happier) |
| **Paseo** for agent handoff and worktree reviews in native apps | Run the desktop daemon, CLI or container and pair the phone through its relay. | Apache-2.0 with third-party exceptions. Optional service rates were unconfirmed. [Product](https://paseo.sh/) · [Licence, 26 Nov](https://github.com/getpaseo/paseo/blob/HEAD/LICENSE) |
| **Moshi** for voice and terminal reattachment on iOS or Android | Install the client and connect a compatible host. Check which continuity features your plan includes. | Free tier. Pro was listed from $9.99/month, $89.99/year or $199 once. [Moshi plans, 26 Nov](https://getmoshi.app/pricing) |
| **Termius** for an SSH client you can use directly from a phone | Install the client and connect with your host’s SSH credentials. Use tmux on the host for a persistent Shell. | Free Starter with in-app purchases. Store prices/features vary. [US store, 26 Nov](https://apps.apple.com/us/app/termius-modern-ssh-client/id549039908) |
| **Blink Shell** for an Apple-device terminal with SSH or Mosh | Install Blink on the device. Use SSH on the host, or install Mosh there for its roaming connection. | A two-week trial and $19.99/year offer were listed. The offer and the supported platform matter. [Blink](https://blink.sh/) · [Mosh upstream, 26 Nov](https://github.com/mobile-shell/mosh) |

## What survives closing the screen?

A browser disconnect leaves the tmux Shell on an awake host. In the timed Linux trial, the second browser read the first browser’s returned line and submitted another command to that same session. A host asleep pauses progress. The earlier Ubuntu service-restart check retained the Shell, while a real guest reboot recreated its saved tab with a **new process**. Saved agent history has its own requirements. [First Shell, two clients](docs/public-media/evidence.md#first-shell) · [Historical Linux continuity checks](CAPABILITIES.md#continuity-what-survives)

## Do I need an account or a second computer?

You can try the real Shell on one host, offline. A separate viewer needs a browser and private access through SSH or restricted Tailscale Serve. Claude Code and Codex use your host-side sign-in and provider terms. Local inference needs Claude Code, Ollama and a model already downloaded to the host. Tools and downloads can still use a network. [Clean Linux Shell](docs/public-media/evidence.md#first-shell) · [Credentials and uploads](SECURITY.md#where-data-goes)

## How do I update or go back?

Keep the previous extracted folder and a backup of your projects and Scheme state. Record the version and launch settings. Extract the reviewed ZIP into a sibling folder. Stop the Scheme web server, keep the host and tmux running, and start Scheme from the new folder under the same account. Check your named session and its output. To roll back, stop that server and restart the previous folder with its original settings. Restore data from backup only if needed and reviewed. Switching interfaces uses the same installation. [Release entry and classic access](RELEASE-NOTES.md) · [Host update guide](INSTALL-HOST.md#updating)

## Physical device checklist

- On the actual Fold, record device, browser, OS and orientation. Reopen the named Shell, read its marker, type with the software keyboard, select and copy output, then fold and unfold.
- On an actual Windows viewer, establish the private route, open the named session, check zoom and selection, and type a second marker. Record what returns on the original laptop.
- Record private route setup separately. Time the handoff from the first returned line to the second device’s returned phrase. Note whether the host stayed awake. Mac host launch, PTY resize and login service, and WSL2 startup, restart and reach each need their own records. [Dated platform matrix](README.md#where-it-was-tried)

## Report the first failed step

For ordinary setup problems, give the maintainer this short report. Keep the copy local until a suitable support route is available.

| Field | What to include |
| --- | --- |
| Release | Tag or ZIP checksum. Say if the ZIP was already on disk. |
| Environment | Host OS, architecture, Node/tmux versions, viewer OS and browser. |
| First failed step | The numbered guide step, exact action, expected result and what appeared. |
| Redacted output | Only the short relevant error or returned line. Remove paths, addresses, project names, tokens and private transcripts. |

For a suspected vulnerability, keep the report private. [Private reporting status](SECURITY.md#report-a-security-issue)
