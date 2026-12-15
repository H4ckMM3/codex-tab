import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { expect, it } from 'vitest';
import { checkInsertion } from '../src/services/typescript/check.js';
import { completionSize } from '../src/services/completion/size.js';

it('rejects new TypeScript errors while tolerating existing errors and using imported types', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'codex-tab-ts-'));
  try {
    writeFileSync(path.join(root, 'api.ts'), 'export function getUser(id: number) { return { id }; }');
    const before = "import { getUser } from './api';\nconst existing: number = 'old';\ngetUser(";
    const input = { root, file: path.join(root, 'app.ts'), text: before + ');', offset: before.length };
    expect(checkInsertion({ ...input, insertion: '12' })).toEqual([]);
    expect(checkInsertion({ ...input, insertion: "'wrong'" })).toContain(2345);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 15000);

it('distinguishes an argument list from a task comment', () => {
  expect(completionSize('const user = getUser(', ');')).toBe('expression');
  expect(completionSize('// Build the user service\n', '')).toBe('block');
});
