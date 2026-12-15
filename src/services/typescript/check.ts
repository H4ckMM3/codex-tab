import * as path from 'node:path';
import ts from 'typescript';

export interface CheckInput {
  file: string;
  root: string;
  text: string;
  offset: number;
  insertion: string;
  buffers?: Record<string, string>;
}

export function checkInsertion({ file, root, text, offset, insertion, buffers = {} }: CheckInput, libraries?: string): number[] {
  let options: ts.CompilerOptions = {
    strict: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.NodeNext,
    jsx: ts.JsxEmit.Preserve,
  };
  const config = ts.findConfigFile(path.dirname(file), candidate => {
    const relative = path.relative(root, candidate);
    return !relative.startsWith('..') && !path.isAbsolute(relative) && ts.sys.fileExists(candidate);
  });
  if (config) {
    const parsed = ts.readConfigFile(config, ts.sys.readFile);
    if (!parsed.error) {
      // Resolve inherited options without scanning the project's include globs.
      const inherited = ts.parseJsonConfigFileContent(parsed.config, { ...ts.sys, readDirectory: () => [] }, path.dirname(config), undefined, config);
      options = { ...options, ...inherited.options };
    }
  }
  options = { ...options, noEmit: true, noCheck: false, skipLibCheck: true };
  const sources = new Map(Object.entries(buffers).map(([name, value]) => [path.normalize(name), value]));
  const host = ts.createCompilerHost(options);
  if (libraries) {
    host.getDefaultLibLocation = () => libraries;
    host.getDefaultLibFileName = compilerOptions => path.join(libraries, ts.getDefaultLibFileName(compilerOptions));
  }
  const readFile = host.readFile.bind(host);
  const fileExists = host.fileExists.bind(host);
  const active = path.normalize(file);
  host.readFile = name => sources.get(path.normalize(name)) ?? readFile(name);
  host.fileExists = name => sources.has(path.normalize(name)) || fileExists(name);

  function diagnostics(value: string) {
    sources.set(active, value);
    const program = ts.createProgram([file], options, host);
    const source = program.getSourceFile(file);
    if (!source) throw new Error('Could not inspect TypeScript document.');
    return [...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source)]
      .filter(error => error.category === ts.DiagnosticCategory.Error);
  }

  const fingerprint = (error: ts.Diagnostic, start: number | undefined) =>
    JSON.stringify([error.code, start, ts.flattenDiagnosticMessageText(error.messageText, '\n')]);
  const existing = new Set(diagnostics(text).map(error => fingerprint(error, error.start)));
  const end = offset + insertion.length;
  return [...new Set(diagnostics(text.slice(0, offset) + insertion + text.slice(offset))
    .filter(error => {
      const start = error.start;
      const mapped = start !== undefined && start >= end ? start - insertion.length : start;
      return !existing.has(fingerprint(error, mapped));
    })
    .map(error => error.code))];
}
