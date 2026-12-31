<div align="center">

<img src=".github/assets/orvynai-banner.svg" alt="OrvynAI: the private AI workbench" width="100%">

<br>

### Your own AI, on your own machine. Chat beside your code, with nothing leaving the box.

<br>

[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-C4F82A?style=flat-square&labelColor=0D0E10)](LICENSE)
[![Last commit](https://img.shields.io/github/last-commit/ZestSlash1/OrvynAI?style=flat-square&color=C4F82A&labelColor=0D0E10)](https://github.com/ZestSlash1/OrvynAI/commits/main)
[![Runs on](https://img.shields.io/badge/runs%20on-Linux%20%C2%B7%20macOS%20%C2%B7%20Windows%20(WSL2)-1C1E22?style=flat-square&labelColor=0D0E10)](#-quick-start)
[![Telemetry](https://img.shields.io/badge/telemetry-none-1C1E22?style=flat-square&labelColor=0D0E10)](#-privacy-by-default)

[**Quick start**](#-quick-start) · [**Features**](#-what-makes-orvynai-different) · [**What's inside**](#-whats-inside) · [**CLI**](#-the-ods-cli) · [**Docs**](#-documentation)

</div>

---

**OrvynAI** turns a GPU box, a Mac, or a Windows PC into a private AI workbench. One installer detects your hardware, picks a model that fits, and brings up a full local stack: model serving, chat, a coding workspace, agents, search, and image tools, all wired together and locked behind your own sign-in.

No cloud account. No subscription. No telemetry. Your prompts, chats, and files stay on hardware you control.

<!--
  Screenshots: drop images into .github/assets/ and uncomment.
  <p align="center">
    <img src=".github/assets/workbench.png" alt="OrvynAI workbench: chat beside the code editor" width="90%">
  </p>
-->

## ✦ What makes OrvynAI different

Most local AI setups stop at a chat box. OrvynAI puts the assistant inside a workspace, so you can talk about your project and edit it in the same window.

<table>
<tr>
<td width="50%" valign="top">

### ⌨️ A coding workbench, not just a chat
Chat and code side by side in **split, chat, or code** mode (`Alt+1`–`3`). Browse the project tree, search across files, open tabs with syntax highlighting for 31 languages, preview Markdown, and review diffs. Saves are conflict-safe: if a file changed on disk, OrvynAI tells you before it overwrites anything.

</td>
<td width="50%" valign="top">

### 📁 Bring your whole project
Upload a folder or a zip and it becomes a workspace project the assistant can read and work in. Large uploads go up in compressed batches and chunks, and the file tree refreshes live while the assistant is working.

</td>
</tr>
<tr>
<td valign="top">

### 🟢 Designed to be lived in
A matte obsidian and acid-lime interface with glass sidebars, a reactive composer, a `⌘K` command palette, and a living "thinking orb" that shows when the model is at work. Motion respects your system's reduced-motion setting.

</td>
<td valign="top">

### 🖼️ Image tools on your own GPU
An opt-in extension adds **Upscayl** image upscaling and **Kandinsky 3** text-to-image, served from a GPU machine on your private network and opened from the dashboard at `/image-tools/`. Image jobs pause the chat model to free GPU memory, then bring it back when the GPU goes idle.

</td>
</tr>
<tr>
<td valign="top">

### 🔁 Your chats follow you
Conversations and your profile are saved on your OrvynAI server, so you can pick up a chat from any device you sign in on.

</td>
<td valign="top">

### 🧠 Any model you like
Run a model locally on your GPU or CPU, or point OrvynAI at any OpenAI-compatible server (llama.cpp, vLLM, Ollama, LM Studio). The bundled LiteLLM routes come pre-wired for a Qwen4 35B-A3B Heretic v3 model.

</td>
</tr>
</table>

Underneath sits a complete self-hosted AI stack: one-command install, GPU detection, a dashboard for models and services, voice, agents and n8n workflows, RAG and private search, and a plug-in extension system.

## ⚡ Quick start

You need Docker with Compose. On supported Linux distributions the installer can install missing prerequisites for you.

> These commands install the `main` branch, which changes as fixes land and is not a signed release. To check or pin what you install, see [Installer Trust](ods/docs/INSTALLER_TRUST.md) and the [verified installer preview](ods/docs/VERIFIED_INSTALL_PREVIEW.md).

### Linux or macOS

```bash
git clone https://github.com/ZestSlash1/OrvynAI.git ~/src/OrvynAI
cd ~/src/OrvynAI
./install.sh
```

On macOS you need Apple Silicon (M1 or newer) with Docker Desktop running. Inference runs natively on Metal while the supporting services run in Docker. Keep the clone outside `~/ods`, which is the default install directory.

### Windows

Open a normal PowerShell window (not "Run as administrator"). Hardware virtualization must be enabled, and first setup needs about 40 GB of free disk space.

```powershell
git clone https://github.com/ZestSlash1/OrvynAI.git $HOME\src\OrvynAI
cd $HOME\src\OrvynAI
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
.\install.ps1
```

The installer can enable WSL2, install Docker Desktop, and set up Ubuntu 24.04, then installs OrvynAI inside Ubuntu. It asks for elevation only when Windows needs it and resumes after any restart. To use an existing distribution, run `.\install.ps1 -Distro <name>` (names come from `wsl -l -v`).

<details>
<summary><b>More install options</b></summary>

<br>

| Goal | Command (from the repo root) |
|---|---|
| No local GPU, use cloud providers through LiteLLM | `./install.sh --cloud` |
| Use a model server you already run (Windows) | `.\install.ps1 -ExternalLlmUrl <url> -ExternalLlmModel <model>` |
| Add Open WebUI as a second chat UI | `./install.sh --with-webui` |
| Skip the small starter model | `./install.sh --no-bootstrap` |
| Move a port that's already taken | `WEBUI_PORT=9090 ./install.sh --with-webui` |

Every port and binding default is listed in [`ods/.env.example`](ods/.env.example).

**Uninstall** (removes the installation and its data, so back up first):

```bash
cd ~/ods
./ods-uninstall.sh --force
```

For a legacy native Windows installation, run this in PowerShell instead:

```powershell
cd $env:USERPROFILE\ods
.\ods.ps1 uninstall --force
```

</details>

### Open it

| Interface | Default URL | What it's for |
|---|---|---|
| **OrvynAI workbench** | http://localhost:3001 | Chat, code, files, and the dashboard panels |
| Dashboard API health | http://localhost:3002/health | Quick health check |
| Open WebUI | http://localhost:3000 | Optional second chat UI |
| LiteLLM API | http://localhost:4000/v1 | OpenAI-compatible API for your own apps |

Send a message in the workbench to confirm the model is answering. A dashboard that loads doesn't prove the model is up.

### Hardware at a glance

| Platform | Status |
|---|---|
| Windows (Docker Desktop + WSL2) | Supported |
| macOS, Apple Silicon (Metal) | Supported |
| Linux + NVIDIA (CUDA, llama.cpp or vLLM) | Supported |
| Linux + AMD Strix Halo (Vulkan) | Supported |
| Linux + AMD discrete GPU | Experimental |
| Linux + Intel Arc (SYCL) | Experimental |

The installer assigns a hardware tier and picks a model and context size from the [model catalog](ods/config/model-library.json). On installs that still need to download their model, you can start chatting on a small starter model while the full one downloads in the background. Details are in the [Support Matrix](ods/docs/SUPPORT-MATRIX.md) and [Model management](ods/docs/MODEL-MANAGEMENT.md).

## 🧩 What's inside

| Area | Services |
|---|---|
| Inference and routing | llama.cpp (llama-server), vLLM, model-router, LiteLLM |
| Workbench and chat | OrvynAI workbench, Open WebUI (optional) |
| Agents and automation | Hermes Agent, n8n, APE (Agent Policy Engine), OpenCode |
| Knowledge and search | TEI embeddings, Qdrant, SearXNG, Perplexica |
| Voice and images | Whisper, Kokoro TTS, ComfyUI, Fooocus, Upscayl + Kandinsky 3 (opt-in) |
| Privacy and operations | Privacy Shield, Token Spy, Langfuse, Tailscale |

Core is inference, routing, the workbench, and the dashboard. Everything else is optional and can be turned on from the installer menu or **Dashboard → Extensions**.

### Build your own extension

Every optional service is a folder with a manifest and a Compose fragment. The dashboard, CLI, and health checks all read from the same registry.

```
ods/extensions/services/my-service/
  manifest.yaml        # name, port, health endpoint, GPU backends
  compose.yaml         # Docker Compose fragment
```

See the [extension guide](ods/docs/development/EXTENSIONS.md).

## 🛠 The `ods` CLI

OrvynAI keeps the `ods` command from its upstream, so existing scripts keep working.

```bash
ods status                # Health checks and GPU status
ods list                  # Every service and its state
ods logs llm              # Tail the model server's logs
ods restart               # Restart the stack

ods mode local            # Local inference
ods mode cloud            # Cloud APIs through LiteLLM
ods mode hybrid           # Local first, cloud fallback

ods enable n8n            # Turn on an extension, then: ods start n8n
ods model list            # Models for your hardware tier
ods config show           # View settings with secrets masked
```

## 🔒 Privacy by default

- **No telemetry.** Local inference, chats, and files stay on your machine.
- **Locked down out of the box.** Service ports bind to `127.0.0.1`, credentials are generated at install time, and remote dashboard access requires sign-in.
- **You choose what goes out.** Web search sends queries to search providers, and any cloud model or integration you enable talks to its own service. Nothing is exposed to your LAN or the internet unless you turn it on.

The [Privacy FAQ](ods/FAQ.md#is-my-data-private) lists every network connection. To report a vulnerability, follow the [security policy](SECURITY.md) instead of opening a public issue.

## 📚 Documentation

| Guide | What's in it |
|---|---|
| [How it works](ods/docs/architecture/HOW-ODS-SERVER-WORKS.md) | A friendly tour of how the pieces fit |
| [Architecture](ARCHITECTURE.md) | Repository and system layout |
| [Quickstart](ods/QUICKSTART.md) | Step-by-step install and troubleshooting |
| [Windows](ods/docs/WINDOWS-QUICKSTART.md) · [macOS](ods/docs/MACOS-QUICKSTART.md) | Platform guides |
| [Model management](ods/docs/MODEL-MANAGEMENT.md) | Switching, importing, and recovering models |
| [Image tools](ods/extensions/services/upscayl/README.md) | Setting up Upscayl and Kandinsky 3 |
| [Extensions](ods/docs/development/EXTENSIONS.md) | Adding your own services |
| [Docs index](ods/docs/README.md) | Everything else |

## 🤝 Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md), keep changes focused, and run the checks for the area you touched (`make lint` and `make test` from `ods/`, plus `npm run lint && npm run build` for the dashboard).

## 🙏 Built on ODS by Osmantic

OrvynAI is built on [ODS (Osmantic Deployment System)](https://github.com/Osmantic/ODS), the open-source local AI stack by [Osmantic](https://github.com/Osmantic) and its contributors. The installer, hardware detection, service stack, and CLI come from ODS. OrvynAI adds the workbench, the new design, workspace projects, conversation sync, and image tools on top. Thank you to everyone who built it. Upstream contributors and credits are listed in [CONTRIBUTORS.md](CONTRIBUTORS.md).

## 📄 License

OrvynAI is licensed under [Apache-2.0](LICENSE), the same license as the ODS code it builds on.

The bundled Portal runtime has its own license, which allows use, modification, and redistribution within ODS and its forks, including commercial use. Third-party components and model weights keep their own licenses. Upscayl's binary and models are AGPL-3.0 and are not bundled here. See [Licensing](ods/LICENSING.md) and the [Portal runtime license](ods/vendor/pixel/LICENSE.md).

<div align="center">

<br>

<sub>Made by <a href="https://github.com/ZestSlash1">ZestSlash1</a> · Built on <a href="https://github.com/Osmantic/ODS">ODS</a></sub>

</div>
