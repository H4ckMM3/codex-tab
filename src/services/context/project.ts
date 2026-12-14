import * as vscode from 'vscode';
import * as path from 'node:path';
import { readFile, stat } from 'node:fs/promises';
import { allowedFile, hasCredentialMarkers } from '../security/files.js';

const MAX_FILE_BYTES = 192_000;
const codeFile = /\.(?:[cm]?[jt]sx?|pyi?|go|rs|java|cs|php|vue|svelte|rb|c|h|cpp|hpp|sql|dart|kt)$/i;
const generatedPath = /(?:^|[\\/])(?:node_modules|vendor|dist|build|coverage|\.venv|\.git)(?:[\\/]|$)/i;

export interface ProjectSnippet {
  file: string;
  line: number;
  excerpt: string;
}

export function importPaths(source: string, file: string, root: string): string[][] {
  const directory = path.dirname(file);
  if (/\.pyi?$/i.test(file)) {
    const groups: string[][] = [];
    for (const match of source.matchAll(/^\s*(?:from\s+([.\w]+)\s+import\s+([\w]+)|import\s+([\w.]+))/gm)) {
      const module = match[1] ?? match[3] ?? '';
      const dots = module.match(/^\.+/)?.[0].length ?? 0;
      const name = module.slice(dots).split('.').join(path.sep);
      const bases = dots ? [path.resolve(directory, ...Array<string>(dots - 1).fill('..'))] : [root, path.join(root, 'src'), directory];
      const candidates = [];
      for (const base of bases) {
        const target = path.join(base, name);
        if (match[2]) candidates.push(path.join(target, match[2]) + '.py');
        if (name) candidates.push(target + '.py', target + '.pyi');
        candidates.push(path.join(target, '__init__.py'));
      }
      groups.push(candidates);
      if (groups.length === 8) break;
    }
    return groups;
  }

  return Array.from(source.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"](\.[^'"\r\n]+)['"]/g))
    .slice(0, 8)
    .map(match => {
      const target = path.resolve(directory, match[1]!);
      const stem = target.replace(/\.[cm]?jsx?$/i, '');
      const suffixes = ['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts'];
      return [target, ...suffixes.map(ext => stem + ext), ...suffixes.map(ext => path.join(target, 'index' + ext))];
    });
}

export function excerptFor(text: string, nearCursor: string, limit: number): { line: number; excerpt: string } {
  const names = new Set(nearCursor.match(/[A-Za-z_$][\w$]{2,}/g) ?? []);
  const lines = text.split(/\r?\n/);
  const match = lines.findIndex(line => {
    const declaration = line.match(/\b(?:function|class|interface|type|const|def|struct|enum|trait|fn|func)\s+([\w$]+)/);
    return declaration && names.has(declaration[1]!);
  });
  const start = Math.max(0, match - 2);
  return { line: start + 1, excerpt: lines.slice(start, start + 60).join('\n').slice(0, limit) };
}

export async function collectProjectContext(
  active: vscode.TextDocument,
  source: string,
  nearCursor: string,
  budget: number,
  signal: AbortSignal,
): Promise<ProjectSnippet[]> {
  const folder = vscode.workspace.getWorkspaceFolder?.(active.uri);
  if (!folder || signal.aborted) return [];
  const root = folder.uri.fsPath;
  const activeFile = active.uri.fsPath;
  const open = new Map((vscode.workspace.textDocuments ?? [])
    .filter(document => document.uri.scheme === 'file')
    .map(document => [document.uri.fsPath, document]));
  const used = new Set([activeFile]);
  const nearbyWords = new Set(nearCursor.toLowerCase().match(/[\w$]+/g) ?? []);
  const snippets: ProjectSnippet[] = [];

  async function add(file: string, requireMatch: boolean): Promise<boolean> {
    if (signal.aborted || snippets.length >= 4 || budget < 150 || used.has(file)) return false;
    const relative = path.relative(root, file);
    if (!relative || relative.startsWith('..') || generatedPath.test(relative) || !codeFile.test(file)) return false;
    if (requireMatch) {
      const stem = path.basename(file).replace(codeFile, '').toLowerCase();
      if (stem.length < 3 || !nearbyWords.has(stem)) return false;
    }
    used.add(file);
    try {
      const info = await stat(file);
      if (!info.isFile() || info.size > MAX_FILE_BYTES || signal.aborted) return false;
      const documentUri = vscode.Uri.file(file);
      if (!await allowedFile(documentUri) || signal.aborted) return false;
      const text = open.get(file)?.getText() ?? await readFile(file, { encoding: 'utf8', signal });
      if (signal.aborted || text.length > MAX_FILE_BYTES || text.includes('\0') || hasCredentialMarkers(text)) return false;
      const snippet = excerptFor(text, nearCursor, Math.min(1400, budget - relative.length));
      if (!snippet.excerpt.trim()) return false;
      snippets.push({ file: relative.split(path.sep).join('/'), ...snippet });
      budget -= snippet.excerpt.length + relative.length;
      return true;
    } catch { return false; }
  }

  for (const candidates of importPaths(source.slice(0, 16_000), activeFile, root)) {
    if (signal.aborted || snippets.length >= 4 || budget < 150) break;
    for (const candidate of candidates) {
      if (signal.aborted || await add(candidate, false)) break;
    }
  }
  for (const file of Array.from(open.keys()).slice(-24).reverse()) {
    if (signal.aborted || snippets.length >= 4 || budget < 150) break;
    await add(file, true);
  }
  return snippets;
}
