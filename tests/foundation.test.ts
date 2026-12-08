import { describe, expect, it } from 'vitest';
import { LruCache } from '../src/services/cache/lru.js';
import { JsonLinesParser } from '../src/services/codex/jsonLines.js';
import { trimSuffixOverlap } from '../src/services/completion/overlap.js';

describe('LRU', () => {
  it('evicts the least recently used entry and supports clearing', () => {
    const c = new LruCache<string, string>(2); c.set('a', '1'); c.set('b', '2'); c.get('a'); c.set('c', '3');
    expect(c.get('b')).toBeUndefined(); expect(c.get('a')).toBe('1'); c.clear(); expect(c.size).toBe(0);
  });
  it('rejects invalid capacity', () => expect(() => new LruCache(0)).toThrow());
});
describe('JSON lines', () => {
  it('handles partial frames and multiple messages', () => {
    const p = new JsonLinesParser(); expect(p.push('{"id":')).toEqual([]);
    expect(p.push('1}\n{"method":"event"}\n')).toEqual([{id:1},{method:'event'}]); p.end();
  });
  it('rejects invalid, oversized and truncated frames without exposing content', () => {
    expect(() => new JsonLinesParser().push('secret\n')).toThrow('Invalid JSON-RPC frame');
    expect(() => new JsonLinesParser(3).push('1234')).toThrow('too large');
    const p = new JsonLinesParser(); p.push('{'); expect(() => p.end()).toThrow('Incomplete');
  });
});
describe('completion overlap', () => {
  it('keeps multiline suggestions while avoiding duplicate suffix', () => {
    expect(trimSuffixOverlap('return x;\n}', '}')).toBe('return x;\n');
    expect(trimSuffixOverlap('hello', 'world')).toBe('hello');
  });
});
