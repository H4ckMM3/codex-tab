import { describe, expect, it, vi } from 'vitest';
import type * as vscode from 'vscode';
import type { ResponsesClient } from '../src/services/responses/client.js';
vi.mock('../src/services/security/files.js', () => ({ allowedDocument: async () => true }));
const commands = vi.hoisted(() => ({ executeCommand: vi.fn() }));
vi.mock('vscode', () => ({
  commands,
  InlineCompletionTriggerKind: { Automatic: 0, Invoke: 1 },
  InlineCompletionItem: class { constructor(public insertText: string, public range: unknown) {} },
  Range: class { constructor(public start: unknown, public end: unknown) {} },
  workspace: { getWorkspaceFolder: () => undefined, isTrusted: true, getConfiguration: () => ({ get: (name: string, fallback: unknown) => name === 'model' ? 'test-model' : fallback }), onDidChangeTextDocument: () => ({ dispose() {} }) },
}));
import { InlineProvider } from '../src/providers/inline.js';

describe('inline completion integration', () => {
  it('records a completed OpenAI response and tags the offered suggestion for acceptance', async () => {
    const log = vi.fn();
    const client = { complete: vi.fn(async () => ' generated') } as unknown as ResponsesClient;
    const provider = new InlineProvider(client, () => {}, log);
    const document = { version: 1, uri: { toString: () => 'file:///test.py' }, languageId: 'python', offsetAt: () => 4, getText: () => 'test' } as unknown as vscode.TextDocument;
    const token = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose() {} }) } as unknown as vscode.CancellationToken;
    const result = await provider.provideInlineCompletionItems(document, {} as vscode.Position, { triggerKind: 1 } as vscode.InlineCompletionContext, token);
    expect(result[0]?.command?.command).toBe('codexTab.suggestionAccepted');
    expect(log).toHaveBeenCalledWith(expect.stringContaining('OpenAI response completed'));
    expect(log).toHaveBeenCalledWith(expect.stringContaining('supplied to VS Code from the OpenAI response'));
    expect(JSON.stringify(log.mock.calls)).not.toContain(' generated');
    provider.dispose();
  });
  it('requests a complete block without truncating it to the ordinary suggestion limit', async () => {
    const block = Array.from({ length: 30 }, (_, index) => `line ${index}`).join('\n');
    const complete = vi.fn(async (...args: [string, string, AbortSignal]) => { void args; return block; });
    const provider = new InlineProvider({ complete } as unknown as ResponsesClient, () => {}, () => {});
    const position = { line: 2, character: 0 } as vscode.Position;
    const document = { version: 1, uri: { toString: () => 'file:///test.py' }, languageId: 'python', offsetAt: () => 4, getText: () => 'test' } as unknown as vscode.TextDocument;
    const token = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose() {} }) } as unknown as vscode.CancellationToken;
    provider.requestBlock({ document, selection: { active: position } } as vscode.TextEditor, 'Build a parser');
    const result = await provider.provideInlineCompletionItems(document, position, { triggerKind: 1 } as vscode.InlineCompletionContext, token);
    expect(result[0]?.insertText).toBe(block);
    expect(complete.mock.calls[0]?.[1]).toContain('Generate a complete, production-minded implementation');
    expect(complete.mock.calls[0]?.[1]).toContain('Build a parser');
    provider.dispose();
  });
  it('offers multiline blocks automatically without truncating at the former 20-line limit', async () => {
    const block = Array.from({ length: 40 }, (_, index) => `line ${index}`).join('\n');
    const complete = vi.fn(async (...args: [string, string, AbortSignal]) => { void args; return block; });
    const provider = new InlineProvider({ complete } as unknown as ResponsesClient, () => {}, () => {});
    const document = { version: 1, uri: { toString: () => 'file:///test.py' }, languageId: 'python', offsetAt: () => 15, getText: () => '# build parser\n' } as unknown as vscode.TextDocument;
    const token = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose() {} }) } as unknown as vscode.CancellationToken;
    const result = await provider.provideInlineCompletionItems(document, {} as vscode.Position, { triggerKind: 0 } as vscode.InlineCompletionContext, token);
    expect(result[0]?.insertText).toBe(block);
    expect(complete.mock.calls[0]?.[1]).toContain('generate its complete useful implementation');
    provider.dispose();
  });
  it('makes one related follow-up after the accepted insertion', async () => {
    const complete = vi.fn<ResponsesClient['complete']>().mockResolvedValue('\nreturn value;');
    const provider = new InlineProvider({ complete } as unknown as ResponsesClient, () => {}, () => {});
    const document = { version: 1, uri: { toString: () => 'file:///test.py' }, languageId: 'python', offsetAt: () => document.version === 1 ? 4 : 9, getText: () => document.version === 1 ? 'test' : 'test done' };
    const position = {} as vscode.Position;
    const context = { triggerKind: 1 } as vscode.InlineCompletionContext;
    const token = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose() {} }) } as unknown as vscode.CancellationToken;
    const request = () => provider.provideInlineCompletionItems(document as unknown as vscode.TextDocument, position, context, token);
    await request();
    document.version = 2;
    const editor = { document, selection: { active: position, isEmpty: true } } as unknown as vscode.TextEditor;
    commands.executeCommand.mockImplementation(async () => { await request(); });
    await provider.offerNextStep(1, editor);
    expect(complete.mock.calls[1]?.[1]).toContain('The user just accepted the code');
    await provider.offerNextStep(2, editor);
    expect(complete).toHaveBeenCalledTimes(2);
    commands.executeCommand.mockReset();
    provider.dispose();
  });
  it('discards a response if the document version changed', async () => {
    let finish!: (value: string) => void; const response = new Promise<string>(resolve => { finish = resolve; });
    const client = { complete: vi.fn(() => response) } as unknown as ResponsesClient;
    const provider = new InlineProvider(client, () => {}, () => {});
    const document = { version: 1, uri: { toString: () => 'file:///test.py' }, languageId: 'python', offsetAt: () => 4, getText: () => 'test' } as unknown as vscode.TextDocument;
    const token = { isCancellationRequested: false, onCancellationRequested: () => ({ dispose() {} }) } as unknown as vscode.CancellationToken;
    const result = provider.provideInlineCompletionItems(document, {} as vscode.Position, { triggerKind: 1 } as vscode.InlineCompletionContext, token);
    await vi.waitFor(() => expect(client.complete).toHaveBeenCalled());
    Object.defineProperty(document, 'version', { value: 2 }); finish(' result');
    expect(await result).toEqual([]); provider.dispose();
  });
});
