import * as vscode from 'vscode';
import { AuthService } from './services/auth/auth.js';
import { ResponsesClient } from './services/responses/client.js';
import { InlineProvider } from './providers/inline.js';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const output = vscode.window.createOutputChannel('Codex Tab');
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 90);
  const auth = new AuthService(context); const client = new ResponsesClient(() => auth.accessToken());
  let busy = false;
  const display = (state: string) => { status.text = `$(sparkle) Codex Tab: ${state}`; status.tooltip = 'Using ChatGPT plan · Click for actions'; status.command = 'codexTab.menu'; };
  const refresh = async () => { if (!vscode.workspace.isTrusted || !vscode.workspace.getConfiguration('codexTab').get('enabled', true)) display('Disabled'); else display(await auth.hasAccess() ? 'Ready' : 'Offline'); };
  const provider = new InlineProvider(client, display, message => output.appendLine(`[${new Date().toISOString()}] ${message}`));
  const run = (fn: () => Promise<void>) => async () => { if (busy) return; busy = true; try { await fn(); } catch (error) { const msg = error instanceof Error ? error.message : 'Unexpected error.'; output.appendLine(`[${new Date().toISOString()}] ${msg}`); void vscode.window.showErrorMessage(`Codex Tab: ${msg}`); } finally { busy = false; await refresh(); } };
  const command = (name: string, fn: () => Promise<void>) => vscode.commands.registerCommand(name, run(fn));
  context.subscriptions.push(output, status, provider,
    vscode.languages.registerInlineCompletionItemProvider({ pattern: '**' }, provider),
    command('codexTab.signIn', async () => { await auth.signIn(); if (await auth.hasAccess()) void vscode.window.showInformationMessage('Codex Tab: ChatGPT plan connected. Select a model.'); }),
    command('codexTab.signOut', async () => { provider.cancel(); provider.clear(); await auth.signOut(); }),
    command('codexTab.toggle', async () => { const cfg = vscode.workspace.getConfiguration('codexTab'); await cfg.update('enabled', !cfg.get('enabled', true), vscode.ConfigurationTarget.Global); provider.cancel(); }),
    command('codexTab.selectModel', async () => { const models = await client.models(AbortSignal.timeout(20000)); if (!models.length) throw new Error('No models are available for this account.'); const selected = await vscode.window.showQuickPick(models.map(m => ({ label: m.displayName, description: m.slug, slug: m.slug })), { placeHolder: 'Using ChatGPT plan — choose a model' }); if (selected) { provider.cancel(); provider.clear(); await vscode.workspace.getConfiguration('codexTab').update('model', selected.slug, vscode.ConfigurationTarget.Global); } }),
    command('codexTab.clearCache', async () => { provider.clear(); void vscode.window.showInformationMessage('Codex Tab cache cleared.'); }),
    vscode.commands.registerCommand('codexTab.suggestionAccepted', async (id: unknown, source: unknown) => {
      if (typeof id !== 'number' || (source !== 'OpenAI' && source !== 'cache')) return;
      output.appendLine(`[${new Date().toISOString()}] Suggestion #${id}: accepted in VS Code (source: ${source}).`);
      const editor = vscode.window.activeTextEditor;
      if (editor) await provider.offerNextStep(id, editor);
    }),
    command('codexTab.logs', async () => { output.show(); }),
    command('codexTab.manageUsage', async () => { await vscode.env.openExternal(vscode.Uri.parse('https://chatgpt.com/settings/usage')); }),
    command('codexTab.generateBlock', async () => { const editor = vscode.window.activeTextEditor; if (!editor) throw new Error('Open a source file and place the cursor where the block should be inserted.'); const instruction = await vscode.window.showInputBox({ prompt: 'Describe the code to generate (sent to OpenAI). Leave empty to use a nearby comment.', placeHolder: 'For example: implement a function that validates email addresses', ignoreFocusOut: true }); if (instruction === undefined) return; if (editor !== vscode.window.activeTextEditor) throw new Error('The active editor changed. Run the command again.'); await vscode.commands.executeCommand('editor.action.inlineSuggest.hide'); provider.requestBlock(editor, instruction); await vscode.commands.executeCommand('editor.action.inlineSuggest.trigger'); }),
    command('codexTab.trigger', async () => { await vscode.commands.executeCommand('editor.action.inlineSuggest.trigger'); }),
    command('codexTab.menu', async () => { const items = [{ label: 'Continue with ChatGPT', command: 'codexTab.signIn' }, { label: 'Sign out', command: 'codexTab.signOut' }, { label: 'Select model', command: 'codexTab.selectModel' }, { label: 'Generate code block', command: 'codexTab.generateBlock' }, { label: 'Enable / disable', command: 'codexTab.toggle' }, { label: 'Manage ChatGPT usage', command: 'codexTab.manageUsage' }, { label: 'Show logs', command: 'codexTab.logs' }, { label: 'Clear cache', command: 'codexTab.clearCache' }]; const choice = await vscode.window.showQuickPick(items, { placeHolder: 'Codex Tab' }); if (choice) { busy = false; await vscode.commands.executeCommand(choice.command); } }),
    vscode.workspace.onDidChangeConfiguration(e => { if (e.affectsConfiguration('codexTab')) { provider.cancel(); provider.clear(); void refresh(); } }),
    vscode.workspace.onDidGrantWorkspaceTrust(() => { void refresh(); }));
  output.appendLine(`[${new Date().toISOString()}] Codex Tab diagnostics started. Logs never include code or tokens. An OpenAI completion event confirms the source of a suggestion.`);
  status.show(); await refresh();
}
