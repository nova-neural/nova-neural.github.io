# MAVYREN AI 2.0 — Developer Edition for Windows

MAVYREN AI is an Electron desktop application for Windows with a regular AI chat and a separate **MAVYREN CODEX** workspace. It connects to the configured OpenAI-compatible Chat Completions API.

> Project language: Russian. See [`README_RU.md`](README_RU.md) for the full Russian guide and feature details.

## Features

- Separate Chat and CODEX workspaces.
- 24 configured model routes supplied for this project.
- CODEX assigns different specialist roles to model responses and synthesizes one combined answer.
- Light theme by default, optional dark theme, saved locally.
- Site-code workflow for sending HTML/CSS/JavaScript with a requested change.
- Local conversation history, model finder, exports, and a branded Windows icon.
- API key is handled by the Electron main process and stored using Electron `safeStorage` when available.

## Requirements

- Windows 10 or later.
- Node.js and npm. Node.js 22 LTS is a good starting point.
- A model provider API key for live model requests.

## Run from source

1. Download or clone this repository.
2. Open Command Prompt in the project folder.
3. Install dependencies:

   ```cmd
   npm install
   ```

4. Run the syntax check:

   ```cmd
   npm run check
   ```

5. Start MAVYREN AI:

   ```cmd
   npm start
   ```

   On Windows, `MAVYREN_START.bat` is also provided; старый `NOVA_START.bat` оставлен как совместимый ярлык. It installs dependencies on first launch and attempts to repair a missing Electron binary from the local Electron cache or installer.

6. Open connection settings in the app and enter your own model provider API key. Never paste the key into source files or commit it to GitHub.

## Build a Windows installer

After dependencies are installed, run:

```cmd
npm run dist
```

The installer is written to the `release` folder. Build artifacts and dependencies are excluded from Git by `.gitignore`.

## CODEX usage and quota

A CODEX run can issue up to 25 model requests: up to 24 independent agent/model calls and one synthesis call. Availability, rate limits, prices, and daily quotas are controlled by the configured model provider and may change. The agent roles are prompt specializations, not separate human experts or a guarantee of correctness. Review generated code and run tests before using it.

## Security notes

- Do not commit API keys, passwords, private tokens, user data, or local application data.
- The application stores the API key locally through Electron `safeStorage` when encryption is available.
- Keep `.env`, private keys, logs, build output, and `node_modules` out of the repository.
- Do not send secrets in support issues or screenshots.

See [`SECURITY.md`](SECURITY.md) for reporting guidance.

## License

No open-source license is included in this repository. Unless a license is added, others should not assume they have permission to reuse, modify, or distribute the source.


## MAVYREN AI 2.0 — Developer Edition

- **Developer Studio:** open a local project folder, browse and edit supported text files, save with Ctrl+S, and run commands in an integrated PowerShell/Bash terminal. File operations are confined to the selected project folder. Terminal commands execute with the current Windows user permissions and require explicit user action.
- **Deep Research:** Web Research integration with lite, standard and deep effort; returns the report and source links.
- **Model Lab:** benchmark all 24 configured chat routes against one prompt, with actual response status and elapsed time. The comparison can issue up to 24 model requests.
- **Long-term memory:** local notes stored in the application profile and added as context to future chat requests. Memory is not synced to cloud.
- **Voice assistant:** speech recognition where supported by Chromium/Windows and local speech synthesis.
- **File analysis:** TXT/MD/code/CSV, PDF text extraction, DOCX text extraction and PNG/JPEG/WebP image inputs. Image analysis requires a model that supports vision.
- **Image generation:** server-side image endpoint; enter an exact image model ID enabled for your provider account. Chat model routes are not automatically image models.
- **Task automation:** save named local command shortcuts and run them manually from an opened project. No background execution.

The research and image tools use the server-side `nova-tools` Edge Function and the provider secret is never sent to the renderer. Tool requests reserve usage against the same per-account monthly MAVYREN quota. The configured provider may apply its own separate balance and rate limits. The image model ID must be verified with your provider before use.

The integrated terminal is a real command shell. Only open trusted project folders and run commands you understand. MAVYREN does not execute generated code or automation scripts without an explicit user action.
