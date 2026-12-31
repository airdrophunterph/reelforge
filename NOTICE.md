# Third-party notices

The MIT license at the root covers original ReelForge source code. Third-party components and separately downloaded models retain their own terms.

- [claude-animation-skills](https://github.com/artemnovitckii/claude-animation-skills/tree/e225238a715e5533c0c8f1579eb159a2b849760a) by Artem Novitckii provides style guides, templates and JavaScript for the renderer. The runtime subset is in [vendor/claude-animation-skills](vendor/claude-animation-skills) with the [upstream MIT notice](vendor/claude-animation-skills/LICENSE). ReelForge uses its own setup and Playwright version. The names of styles describe visual references and imply no affiliation.
- The [font files and OFL notices](vendor/claude-animation-skills/kit/fonts) come from the same kit.
- The web interface includes style previews and a sample narrated with Kokoro. The synthetic reference voices in voice/voices are for the optional OmniVoice integration. See [voice notes](docs/voice.md) for its noncommercial restrictions. No private projects or user voice samples are required to build.
- Setup downloads [Kokoro ONNX model files](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0), Python packages, Node packages, and a Playwright Chromium build. FFmpeg is supplied by the user. Model, AI service and voice provider terms apply separately.
