# Codex Tab (experimental MVP)

VS Code inline code completion using the documented Sign in with ChatGPT open-source flow and direct Responses API requests. A qualifying ChatGPT account and permission to use its plan in this app are required. No API key is requested. This independent community project is not an official OpenAI or Microsoft extension. An eligible account is required; access depends on OpenAI availability and terms. This is an experimental implementation.

## Install and verify

Download [Codex Tab 0.1.11 (beta)](https://github.com/H4ckMM3/codex-tab/releases/tag/v0.1.11), then follow these steps.

1. In VS Code, choose **Extensions: Install from VSIX…** and select the downloaded `codex-tab-0.1.11.vsix`. Reload VS Code if prompted.
2. Open and trust a local folder, then open a regular source file inside it. Completions are disabled in untrusted workspaces, unsaved files and files outside the workspace.
3. Run **Codex Tab: Continue with ChatGPT**, choose **Add ChatGPT account**, and approve plan usage in the system browser. The browser returns to a temporary `127.0.0.1` listener. Return to VS Code and check for the connection message. On SSH or remote extension hosts, the browser must be able to reach the extension host's loopback interface; this scenario has not been tested.
4. Run **Codex Tab: Select model** and select a model from the account catalog. Model listing alone does not guarantee inference entitlement.
5. Place the cursor in a source file and type or run **Codex Tab: Trigger inline completion**. A completed response appears as VS Code ghost text. Accept with the editor's standard inline suggestion binding (normally Tab), dismiss with Esc. Ensure `editor.inlineSuggest.enabled` is enabled. If nothing appears, run **Codex Tab: Show diagnostic logs**, check the status bar and VS Code's inline-suggestion settings.
6. Use **Codex Tab: Sign out** to remove local credentials and attempt session revocation. **Codex Tab: Manage ChatGPT usage** opens usage settings. If authorization or inference fails, report the sanitized error and platform; do not share tokens or source code.

The first successful inference, rather than successful sign-in or model listing, confirms plan usage for that request. Account eligibility, preview availability, model access and limits are controlled by OpenAI. See [Sign in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in), [models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference), and [preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations).

## Project context

In a trusted workspace, completions can use up to four related source excerpts. Codex Tab prioritizes direct local JavaScript, TypeScript, and Python imports and checks open source files for names mentioned near the cursor. The prompt includes relative paths and excerpts, with a combined budget of about 2,400 characters for ordinary suggestions or 4,800 for explicit blocks. Set `codexTab.projectContext.enabled` to `false` to keep requests scoped to the current file. Aliases, transitive dependencies, and a full project index are outside this version's scope.

## Symbol-aware suggestions

Codex Tab asks VS Code for definitions, type definitions, and up to two usage examples for a symbol near the cursor. Only bounded excerpts from allowed files in the current workspace are sent when project context is enabled. Results depend on the language support installed in VS Code.

The extension checks TypeScript and TSX insertions locally against the current source and project options. It skips suggestions that introduce errors or cannot be checked in time. Ordinary suggestions adapt to the cursor: expressions stay short, and comments or block boundaries can produce longer insertions. After accepting a suggestion, Codex Tab can offer one related next step at the same cursor. Set `codexTab.nextStep.enabled` to `false` to disable it.

## Generate a larger block

Run **Codex Tab: Generate code block**, describe the task in the input box, and wait without editing the file. The task text and a bounded prefix and suffix of the current file are sent to OpenAI. Leave the input empty to rely on a nearby comment. Review the ghost text and accept it with Tab. The default block limit is 500 lines and the default timeout is 120 seconds; use `codexTab.maxBlockLines` and `codexTab.blockTimeoutMs` to adjust them. Responses beyond the line limit are discarded rather than cut off. The model may still return incomplete or incorrect code. This is a single-file insertion assistant, not a multi-file agent.

The **Codex Tab: Show diagnostic logs** output shows input, output, total and cached-input tokens when OpenAI provides those counts in the completed response. A cache hit sends no new request. An interrupted or cancelled request can still consume tokens even when its usage is unavailable. Token counts are not a remaining subscription balance.

## Privacy and security

OpenAI receives the task description, a bounded prefix and suffix of the active file, and related excerpts when project context is enabled. File content is untrusted data and the request has no tools. The extension requires Workspace Trust; it blocks non-file documents, outside-workspace paths, symlink paths, common credential names and content markers, configured `codexTab.excludedFiles`, and per-directory `.gitignore` and `.codexignore` rules. Ignore matching is conservative and does not implement Git's global excludes or `.git/info/exclude`. Secret detection is heuristic and **cannot guarantee detection of every secret**: review files before enabling, and add sensitive paths to exclusions. Logs contain request status and token counts, but not prompts, generated code, or access and refresh tokens. Suggestions are held in memory only. Account credentials use VS Code SecretStorage; the host ID and active registration are local. Telemetry is not implemented.

Requests use `store: false`, `stream: true`, array input, and no tools. The model may still produce an incorrect or unwanted suggestion; inspect code before accepting it. No latency or quality guarantees are made. Large or truncated responses and errors do not modify files.

## Development

Node.js 22+ is recommended for the packaging tool. Run `npm install`, `npm run dev`, `npm run build`, `npm run lint`, `npm test`, and `npm run package`. Press F5 to launch Extension Development Host after building. Test suite uses mock HTTP and does not authenticate to OpenAI. `npm run package` creates `outputs/codex-tab.vsix`.

## Known limitations

Sign-in and inference have been observed in a single local test; cross-platform and other account configurations remain unverified. The extension has no full project index, next-edit suggestions, UI localization, model recommendation, acceptance statistics or adaptive debounce. It caches up to 100 exact-context results. Streaming is collected until successful completion, so ghost text is not streamed incrementally. This MVP runs one generation at a time; it does not promise Copilot-level latency. The original request's broader features remain unimplemented.

The `glob` override applies only to the development VSIX packager; its major-version compatibility is checked by packaging. `npm audit` should be rerun when dependencies change.

## License

The project is licensed under the [MIT License](LICENSE). Third-party licenses are included in `THIRD_PARTY_LICENSES`. OpenAI services and trademarks are subject to their own terms.
