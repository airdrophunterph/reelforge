# ReelForge

**Turn a topic into a narrated animation on your computer.** Connect your own AI writer, choose a style and a voice, and export a subtitled MP4. You can also edit the script, direct each scene and cut the result on a timeline.

[Download for macOS](https://github.com/airdrophunterph/reelforge/releases/latest/download/ReelForge-macOS-universal.zip) · [Download for Windows](https://github.com/airdrophunterph/reelforge/releases/latest/download/ReelForge-Windows-x64.zip) · [Install](#install) · [Make your first video](#make-your-first-video) · [MIT license](LICENSE)

[![Watch the 27-second ReelForge teaser showing an idea and an animated film](media/teaser.gif)](https://airdrophunterph.github.io/reelforge/#teaser)

**[Play the teaser with sound · 0:27](https://airdrophunterph.github.io/reelforge/#teaser)**

| [Watch the demo · 0:47](https://airdrophunterph.github.io/reelforge/#demo) | [Watch the explainer · 1:27](https://airdrophunterph.github.io/reelforge/#explainer) |
| --- | --- |
| [![Walk through the editor](media/demo.gif)](https://airdrophunterph.github.io/reelforge/#demo) | [![See how ReelForge draws scenes](media/explainer.gif)](https://airdrophunterph.github.io/reelforge/#explainer) |
| Follow a project from a sentence through voice selection and export. | See how the AI plans a story, draws scenes and checks the result. |

The clips show an earlier Mac build. Select a preview for full playback, captions and alternate formats.

## Sample videos

| [2D linework · 0:13](https://airdrophunterph.github.io/reelforge/#linework) | [3D animation · 0:10](https://airdrophunterph.github.io/reelforge/#space) | [Hachikō · 0:17](https://airdrophunterph.github.io/reelforge/#hachiko) |
| --- | --- | --- |
| [![Watch a line graph grow into a tree](media/linework.gif)](https://airdrophunterph.github.io/reelforge/#linework) | [![Watch planets and a neon street scene](media/space.gif)](https://airdrophunterph.github.io/reelforge/#space) | [![Watch the narrated story of Hachikō](media/hachiko.gif)](https://airdrophunterph.github.io/reelforge/#hachiko) |

## Install

This first release includes compiled apps. The one-time setup installs the renderer, Chromium and Kokoro speech files. You need an internet connection for setup, [Python 3.11–3.13](https://www.python.org/downloads/), [Node.js 24+ with npm](https://nodejs.org/) and [FFmpeg with ffprobe](https://ffmpeg.org/download.html). No Go or Swift compiler is needed for the downloads.

### macOS 13 or later · Apple silicon and Intel

1. Install the prerequisites. If you use Homebrew, run `brew install python@3.12 node ffmpeg`.
2. Unzip the [Mac download](https://github.com/airdrophunterph/reelforge/releases/latest/download/ReelForge-macOS-universal.zip) in a writable folder. Keep the whole **ReelForge** folder together.
3. Open **Setup.command**. Wait for “ReelForge is ready,” then open **Reelforge.app**. Quit the app fully to stop its background process.

### Windows 10 or 11 · x64

1. Install the prerequisites. With Windows Package Manager, run these commands in PowerShell and reopen the terminal afterward.

   ```powershell
   winget install -e --id Python.Python.3.12
   winget install -e --id OpenJS.NodeJS.LTS
   winget install -e --id Gyan.FFmpeg
   ```

2. Choose **Extract All** on the [Windows download](https://github.com/airdrophunterph/reelforge/releases/latest/download/ReelForge-Windows-x64.zip). Use a short writable path such as `C:\ReelForge`.
3. Run **Setup.cmd** once. Open **ReelForge.exe** to launch the local app in your browser. Keep its console open while rendering. Press **Ctrl+C** there to stop it.

Both builds run at [127.0.0.1:3100](http://127.0.0.1:3100). The Mac build is ad hoc signed and has no Apple notarization. The Windows build is unsigned. Your OS may display a warning. Check the [release checksums](https://github.com/airdrophunterph/reelforge/releases/latest/download/SHA256SUMS.txt) before running anything. You can also [build from source](#build-from-source).

## Connect your AI

Create a local account. The first account owns this installation and can use the AI command-line tools signed in on the computer. Choose **AI writer** during setup or open **Settings** later.

| Writer | What to do |
| --- | --- |
| [Codex](https://developers.openai.com/codex/cli/) | Install the CLI and run `codex login` with your own eligible ChatGPT account. Select **Codex**. |
| [Claude Code](https://code.claude.com/docs/en/overview) | Install and sign in through `claude` locally. Select **Claude Code**. |
| [Ollama](https://ollama.com/) | Start Ollama, pull a model that can write code and return JSON, then pick that model in ReelForge. |
| OpenAI or Anthropic API | Choose the provider and enter your own API key in Settings. API use is billed separately. |

Select **Connect and test**. Check that the writer replies before continuing. Sign in through the provider’s own CLI for subscriptions. Never enter passwords, session cookies or subscription tokens in the project prompt. Plan limits and provider terms apply. ReelForge includes no subscription or shared keys.

## Make your first video

1. Choose **Kokoro** for free local English narration. Listen to a voice preview. ElevenLabs is optional and uses your own API key.
2. Open **Create** and enter a topic. For example, try *Why are airplane windows round? Show a window corner close up and explain the shape in plain English.*
3. Start with **15 seconds**, **English**, **9:16** and **720p**. Pick a visual style. Choose **Make video** to run all stages automatically. Each scene can take several minutes and multiple AI calls.
4. Choose **Edit step by step** for more control. Review the facts and opening line in **Script**, change voice delivery, then adjust shots or reorder them in **Scenes**.
5. Open **Studio** to trim clips, add text, adjust sound or refine captions. In **Export**, render and download your MP4. You can also save SRT and VTT captions. Return to **Videos** to reopen projects.

For a longer project, see the [Studio controls](docs/studio.md), [episode series guide](docs/series.md) and [voice guide](docs/voice.md). Spoken Studio commands are a Mac app feature. The optional Filipino voice engine requires a separate source install and is for noncommercial use only.

## Privacy and troubleshooting

- Project files, the SQLite database and the key that protects saved credentials live in `data/`. Back up the entire folder privately before upgrading. Close the old app before copying that folder into a new installation. Keep logs, keys and project files out of public issues.
- Cloud writers receive prompts, scripts and relevant scene information. ElevenLabs receives text for narration if selected. Choose local Ollama and Kokoro for local processing. Leave the server bound to localhost.
- **Writer missing?** Check that its CLI runs in a new terminal on this machine, sign in, then restart ReelForge. Use the first local account for CLI connections.
- **Voice or renderer missing?** Check `node -v`, `ffmpeg -version` and `ffprobe -version`. Run setup again from the extracted folder. If you moved it after setup, rerun setup in the new location.
- **Render stopped?** Check provider usage, free space and the failed scene. Retry after correcting the issue. Completed scenes can be reused.

## Build from source

Install the runtime prerequisites above and Go matching [api/go.mod](api/go.mod). The native Mac window also needs Xcode command line tools.

```sh
git clone https://github.com/airdrophunterph/reelforge.git
cd reelforge
./Setup.command
./build.sh app
open dist/Reelforge.app
```

For the browser interface on macOS use `./build.sh && ./bin/reelforge`. On Windows run `Setup.cmd` first, then build from PowerShell.

```powershell
cd web
npm ci
npm run build
cd ..
Copy-Item -Recurse -Force web/out/* api/ui/
cd api
go build -trimpath -o ../ReelForge.exe .
cd ..
.\ReelForge.exe
```

Run `go test ./...` in `api/` and `npm test` in `web/`. On macOS, `tests/stack.sh up` starts an isolated fixture writer. Run `python3 tests/api.py Writers Video Studio`, then `tests/stack.sh down`. The optional `tests/real_voice.py` uses your actual provider. Maintainers can build both ZIPs from a clean commit on macOS with `scripts/package.sh`.

Issues and pull requests are welcome. Include the OS, version, reproduction steps and sanitized logs. Original source is [MIT licensed](LICENSE). See [third-party notices](NOTICE.md) for animation styles, fonts and model terms.
