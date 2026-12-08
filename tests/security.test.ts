import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import type * as vscode from 'vscode';
const env = vi.hoisted(() => ({ root: '', trusted: true, excluded: [] as string[] }));
vi.mock('vscode', () => ({ workspace: { get isTrusted() { return env.trusted; }, getWorkspaceFolder: () => ({ uri: { scheme:'file', fsPath:env.root } }), getConfiguration: () => ({ get: () => env.excluded }) } }));
import { allowedDocument } from '../src/services/security/files.js';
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
