import * as path from 'node:path';
import { readFile, stat } from 'node:fs/promises';
import * as vscode from 'vscode';
import { allowedFile, hasCredentialMarkers } from '../security/files.js';

type Definition = vscode.Location | vscode.LocationLink;
type SymbolExcerpt = { file: string; line: number; kind: 'definition' | 'type' | 'usage'; text: string };

async function lookup<T>(command: string, document: vscode.TextDocument, position: vscode.Position, signal: AbortSignal): Promise<T[]> {
  if (signal.aborted) return [];
  let timer: ReturnType<typeof setTimeout>;
  let cancel: () => void;
  const deadline = new Promise<T[]>(resolve => {
    cancel = () => resolve([]);
    timer = setTimeout(cancel, 450);
    signal.addEventListener('abort', cancel, { once: true });
  });
  return Promise.race([
    deadline,
    vscode.commands.executeCommand<T[]>(command, document.uri, position).then(found => found ?? [], () => []),
  ]).finally(() => {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
  });
}

export async function collectDefinitions(document: vscode.TextDocument, before: string, offset: number, signal: AbortSignal): Promise<SymbolExcerpt[]> {
  const folder = vscode.workspace.getWorkspaceFolder(document.uri);
  if (!folder || signal.aborted) return [];
  const root = folder.uri.fsPath;
  const nearby = before.slice(-350);
  const names = new Set<string>();
  const positions: vscode.Position[] = [];
  for (const match of [...nearby.matchAll(/[A-Za-z_$][\w$]*/g)].reverse()) {
    if (names.has(match[0])) continue;
    names.add(match[0]);
    positions.push(document.positionAt(offset - nearby.length + match.index!));
    if (positions.length === 4) break;
  }

  const result: SymbolExcerpt[] = [];
  const seen = new Set<string>();
  const fileCache = new Map<string, string[] | undefined>();

  async function add(item: Definition, kind: SymbolExcerpt['kind']): Promise<boolean> {
    const uri = 'targetUri' in item ? item.targetUri : item.uri;
    const range = 'targetUri' in item ? item.targetRange : item.range;
    const relative = path.relative(root, uri.fsPath);
    if (!relative || relative.startsWith('..') || /(?:^|[\\/])(?:node_modules|dist|vendor|\.venv)(?:[\\/]|$)/i.test(relative)) return false;
    const fileKey = uri.toString();
    const key = fileKey + ':' + range.start.line;
    if (seen.has(key) || signal.aborted) return false;
    seen.add(key);
    try {
      if (!fileCache.has(fileKey)) {
        fileCache.set(fileKey, undefined);
        if (!await allowedFile(uri) || signal.aborted) return false;
        const open = vscode.workspace.textDocuments.find(file => file.uri.toString() === fileKey);
        if (!open && (await stat(uri.fsPath)).size > 192_000) return false;
        const text = open?.getText() ?? await readFile(uri.fsPath, { encoding: 'utf8', signal });
        if (text.length > 192_000 || hasCredentialMarkers(text) || text.includes('\0')) return false;
        fileCache.set(fileKey, text.split(/\r?\n/));
      }
      const lines = fileCache.get(fileKey);
      if (!lines || signal.aborted) return false;
      const line = range.start.line;
      const start = kind === 'usage' ? Math.max(0, line - 1) : line;
      const end = kind === 'usage' ? line + 3 : Math.min(Math.max(line + 4, range.end.line + 1), line + 16);
      const text = lines.slice(start, end).join('\n').slice(0, kind === 'usage' ? 350 : 650);
      if (!text.trim()) return false;
      result.push({ file: relative.split(path.sep).join('/'), line: start + 1, kind, text });
      return true;
    } catch { return false; }
  }

  const groups = await Promise.all(positions.map(async position => {
    const [definitions, types] = await Promise.all([
      lookup<Definition>('vscode.executeDefinitionProvider', document, position, signal),
      lookup<Definition>('vscode.executeTypeDefinitionProvider', document, position, signal),
    ]);
    return { position, definitions, types };
  }));
  for (const group of groups) {
    for (const definition of group.definitions.slice(0, 3)) {
      if (result.length >= 4) break;
      await add(definition, 'definition');
    }
    for (const type of group.types.slice(0, 3)) {
      if (result.length >= 4) break;
      await add(type, 'type');
    }
    if (result.length === 0) continue;

    // Retrieve examples for the same resolved symbol, not for matching names.
    const references = await lookup<vscode.Location>('vscode.executeReferenceProvider', document, group.position, signal);
    let examples = 0;
    for (const reference of references.slice(0, 16)) {
      if (reference.uri.toString() !== document.uri.toString() && await add(reference, 'usage')) examples++;
      if (examples === 2 || signal.aborted) break;
    }
    break;
  }
  return result;
}
