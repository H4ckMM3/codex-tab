import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import type * as vscode from 'vscode';
const env = vi.hoisted(() => ({ root: '', trusted: true, excluded: [] as string[], executeCommand: vi.fn() }));
vi.mock('vscode', () => ({ commands: { executeCommand: env.executeCommand }, Uri: { file: (file: string) => ({ scheme: 'file', fsPath: file }) }, workspace: { textDocuments: [], get isTrusted() { return env.trusted; }, getWorkspaceFolder: () => ({ uri: { scheme:'file', fsPath:env.root } }), getConfiguration: () => ({ get: () => env.excluded }) } }));
import { allowedDocument } from '../src/services/security/files.js';
import { collectDefinitions } from '../src/services/context/definitions.js';
import { collectProjectContext } from '../src/services/context/project.js';
const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root,{recursive:true,force:true}))); env.trusted = true; env.excluded = []; });
describe('file protection integration', () => {
  it('blocks sensitive names, ignored paths, credential markers, and untrusted workspaces', async () => {
    env.root = await mkdtemp(path.join(tmpdir(), 'codex-tab-test-')); roots.push(env.root);
    await mkdir(path.join(env.root,'src'));
    await writeFile(path.join(env.root,'.gitignore'),'src/private.py\n');
    const test = async (name: string, text = 'print(1)') => { const file = path.join(env.root,name); await writeFile(file,text); return allowedDocument({ uri: { scheme:'file', fsPath:file }, getText: () => text } as vscode.TextDocument); };
    expect(await test('src/ok.py')).toBe(true);
    expect(await test('src/private.py')).toBe(false);
    expect(await test('.env.local')).toBe(false);
    expect(await test('src/other.py', 'password = "supersecretpassword"')).toBe(false);
    env.excluded = ['src/blocked.py']; expect(await test('src/blocked.py')).toBe(false);
    env.trusted = false; expect(await test('src/trust.py')).toBe(false);
  });
});

it('uses imported APIs while excluding ignored and credential-bearing neighbors', async () => {
  env.root = await mkdtemp(path.join(tmpdir(), 'codex-tab-context-'));
  roots.push(env.root);
  await writeFile(path.join(env.root, '.codexignore'), 'internal.ts\n');
  await writeFile(path.join(env.root, 'users.ts'), 'export function findUser(id: number) {}');
  await writeFile(path.join(env.root, 'internal.ts'), 'export const internal = 42;');
  await writeFile(path.join(env.root, 'config.ts'), 'export const api_key = "example-test-value";');
  const document = { uri: { scheme: 'file', fsPath: path.join(env.root, 'app.ts') } } as vscode.TextDocument;
  const source = "import {findUser} from './users.js';\nimport './internal';\nimport './config';";
  const snippets = await collectProjectContext(document, source, 'findUser', 2400, new AbortController().signal);
  expect(snippets).toEqual([{ file: 'users.ts', line: 1, excerpt: 'export function findUser(id: number) {}' }]);
  await expect(collectProjectContext(document, source, 'findUser', 2400, AbortSignal.abort())).resolves.toEqual([]);
});

it('retrieves definitions, types and allowed references for the same symbol', async () => {
  env.root = await mkdtemp(path.join(tmpdir(), 'codex-tab-symbol-'));
  roots.push(env.root);
  const location = (name: string) => ({
    uri: { scheme: 'file', fsPath: path.join(env.root, name), toString: () => name },
    range: { start: { line: 0 }, end: { line: 0 } },
  });
  const fixtures = {
    'api.ts': 'export function getUser(id: UserId) {}',
    'types.ts': 'export type UserId = number;',
    'other.ts': 'getUser(3);',
    'private.ts': 'getUser(8);',
  };
  await Promise.all(Object.entries(fixtures).map(([file, body]) => writeFile(path.join(env.root, file), body)));
  await writeFile(path.join(env.root, '.codexignore'), 'private.ts\n');
  env.executeCommand.mockImplementation(async (command: string) => {
    if (command === 'vscode.executeDefinitionProvider') return [location('api.ts')];
    if (command === 'vscode.executeTypeDefinitionProvider') return [location('types.ts')];
    return [location('private.ts'), location('other.ts')];
  });
  const position = { line: 0, character: 0 };
  const doc = { uri: location('app.ts').uri, positionAt: () => position } as unknown as vscode.TextDocument;
  const result = await collectDefinitions(doc, 'getUser(', 8, new AbortController().signal);
  expect(result.map(item => [item.kind, item.file])).toEqual([
    ['definition', 'api.ts'], ['type', 'types.ts'], ['usage', 'other.ts'],
  ]);
  expect(env.executeCommand).toHaveBeenCalledWith('vscode.executeReferenceProvider', doc.uri, position);
});
