/** Incremental newline-delimited JSON parser; invalid input is rejected without leaking content. */
export class JsonLinesParser {
  private buffer = '';
  constructor(private readonly maxBufferBytes = 1024 * 1024) {}
  push(chunk: string): unknown[] {
    this.buffer += chunk;
    const lines = this.buffer.split('\n');
    this.buffer = lines.pop() ?? '';
    if (Buffer.byteLength(this.buffer) > this.maxBufferBytes) { this.buffer = ''; throw new Error('JSON-RPC frame too large'); }
    const parsed: unknown[] = [];
    for (const line of lines) {
      if (Buffer.byteLength(line) > this.maxBufferBytes) throw new Error('JSON-RPC frame too large');
      if (line.trim()) {
        try { parsed.push(JSON.parse(line)); } catch { throw new Error('Invalid JSON-RPC frame'); }
      }
    }
    return parsed;
  }
  end(): void {
    if (this.buffer.trim()) { this.buffer = ''; throw new Error('Incomplete JSON-RPC frame'); }
    this.buffer = '';
  }
}
