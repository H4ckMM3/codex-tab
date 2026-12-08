import * as vscode from 'vscode';
import * as path from 'node:path';
import { promises as fs } from 'node:fs';
import ignore from 'ignore';

// Fail closed for non-file, outside-workspace, symlink, ignored and commonly sensitive files.
export async function allowedDocument(document: vscode.TextDocument): Promise<boolean> {
  if (!vscode.workspace.isTrusted || document.uri.scheme !== 'file') return false;
  const folder = vscode.workspace.getWorkspaceFolder(document.uri); if (!folder || folder.uri.scheme !== 'file') return false;
  const root = folder.uri.fsPath, file = document.uri.fsPath, relative = path.relative(root, file);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return false;
  const parts = relative.split(path.sep); const base = parts.at(-1)?.toLowerCase() ?? '';
  if (parts.some(p => ['.git', '.ssh', '.aws', '.gnupg'].includes(p.toLowerCase())) || /^\.env(?:\.|$)/i.test(base) || /(?:^|[._-])(secret|password|credentials|private[_-]?key)(?:[._-]|$)/i.test(base) || /\.(?:pem|p12|pfx|key|crt|cer|jks|keystore)$/i.test(base) || /^id_(?:rsa|dsa|ecdsa|ed25519)(?:\.|$)/i.test(base)) return false;
  try {
    const [realRoot, realFile] = await Promise.all([fs.realpath(root), fs.realpath(file)]);
    const realRelative = path.relative(realRoot, realFile); if (realRelative.startsWith('..') || path.isAbsolute(realRelative) || realRelative !== relative) return false;
    const user = vscode.workspace.getConfiguration('codexTab', document.uri).get<string[]>('excludedFiles', []);
    if (ignore().add(user).ignores(relative.split(path.sep).join('/'))) return false;
    for (let depth = 0; depth < parts.length; depth++) {
      const directory = path.join(root, ...parts.slice(0, depth)); const relativeToDirectory = parts.slice(depth).join('/');
      for (const name of ['.gitignore', '.codexignore']) {
        try { const data = await fs.readFile(path.join(directory, name), 'utf8'); if (ignore().add(data).ignores(relativeToDirectory)) return false; }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return false; }
      }
    }
    // Do not transmit a buffer containing common credential markers even under a benign name.
    const text = document.getText();
    if (/-----BEGIN (?:[A-Z ]*PRIVATE KEY|CERTIFICATE)-----|\b(?:sk|ghp|github_pat)_[A-Za-z0-9_-]{16,}|\bAKIA[0-9A-Z]{16}\b|\b(?:password|secret|api[_-]?key|access[_-]?token)\s*[:=]\s*["'][^"'\n]{8,}["']/i.test(text)) return false;
    return true;
  } catch { return false; }
}
