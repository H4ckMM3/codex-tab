export type CompletionSize = 'expression' | 'statement' | 'block';

export function completionSize(before: string, after: string): CompletionSize {
  const lines = before.split(/\r?\n/);
  const current = lines.pop()?.trim() ?? '';
  const previous = lines.reverse().find(line => line.trim())?.trim() ?? '';
  const context = current || previous;
  if (/^(?:\/\/|#|\/\*|\*)/.test(context) || /(?:\{|\}|:)\s*$/.test(context)) return 'block';
  const suffixOnLine = after.split(/\r?\n/, 1)[0]?.trim();
  if (suffixOnLine || /(?:\(|,|\.|\?\.|\[|=)\s*$/.test(current)) return 'expression';
  return current ? 'statement' : 'block';
}

export const sizeInstructions: Record<CompletionSize, string> = {
  expression: 'The cursor is in an expression or argument list. Complete the expression in place. Prefer one line and respect the existing delimiters after the cursor.',
  statement: 'Complete the current statement. Use only a few lines unless a coherent block is necessary.',
  block: 'Prefer a complete coherent block when a comment, declaration or nearby code indicates a task. Keep scope limited to that task.',
};
