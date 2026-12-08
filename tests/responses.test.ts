import { describe, expect, it, vi } from 'vitest';
import { ApiError, ResponsesClient, SseParser } from '../src/services/responses/client.js';

const event = (obj: unknown) => `data: ${JSON.stringify(obj)}\n\n`;
const stream = (...chunks: string[]) => new Response(new ReadableStream({ start(c) { for (const chunk of chunks) c.enqueue(new TextEncoder().encode(chunk)); c.close(); } }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
describe('Responses API integration with mocked HTTP', () => {
  it('uses the account catalog and sends the documented no-tools request', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ models: [{ slug: 'chosen', display_name: 'Chosen', visibility: 'list' }, { slug: 'hidden', display_name: 'Hidden', visibility: 'hide' }] })).mockResolvedValueOnce(stream(event({type:'response.output_text.delta',delta:'x\n'}), event({type:'response.output_text.delta',delta:'y'}), event({type:'response.completed'})));
    const client = new ResponsesClient(async () => 'test-token', fetcher);
    expect(await client.models()).toEqual([{slug:'chosen',displayName:'Chosen'}]);
    expect(await client.complete('chosen', 'context', new AbortController().signal)).toBe('x\ny');
    const [url, options] = fetcher.mock.calls[1]!;
    expect(url).toBe('https://api.openai.com/v1/responses');
    const request = JSON.parse(String(options?.body));
    expect(request).toMatchObject({model:'chosen',store:false,stream:true,input:[{role:'user',content:'context'}]});
    expect(request.tools).toBeUndefined(); expect(request.instructions).toBeTypeOf('string');
    expect((options?.headers as Record<string,string>).Authorization).toBe('Bearer test-token');
  });
  it('reports server-provided usage and does not invent missing token counts', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(stream(event({type:'response.output_text.delta',delta:'code'}), event({type:'response.completed',response:{usage:{input_tokens:100,output_tokens:20,total_tokens:120,input_tokens_details:{cached_tokens:30}}}}))).mockResolvedValueOnce(stream(event({type:'response.completed'})));
    const client = new ResponsesClient(async () => 'token', fetcher); const onUsage = vi.fn();
    await client.complete('model','context',new AbortController().signal,onUsage);
    expect(onUsage).toHaveBeenLastCalledWith({ input:100,output:20,total:120,cachedInput:30 });
    await client.complete('model','context',new AbortController().signal,onUsage);
    expect(onUsage).toHaveBeenLastCalledWith(undefined);
  });
  it('uses the completed text event when text deltas are absent and does not duplicate deltas', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(stream(event({type:'response.output_text.done',text:'full code'}),event({type:'response.completed'}))).mockResolvedValueOnce(stream(event({type:'response.output_text.delta',delta:'code'}),event({type:'response.output_text.done',text:'code'}),event({type:'response.completed'})));
    const client = new ResponsesClient(async () => 'token', fetcher);
    expect(await client.complete('model','x',new AbortController().signal)).toBe('full code');
    expect(await client.complete('model','x',new AbortController().signal)).toBe('code');
  });
  it('reads final output text when stream text events are absent and reports safe metadata', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(stream(event({type:'response.completed',response:{output:[{type:'reasoning'},{type:'message',content:[{type:'output_text',text:'final code'},{type:'refusal',refusal:'sensitive text'}]}],usage:{input_tokens:10,output_tokens:8,total_tokens:18,output_tokens_details:{reasoning_tokens:3}}}})));
    const client = new ResponsesClient(async () => 'token', fetcher); const usage = vi.fn(), diagnostic = vi.fn();
    expect(await client.complete('model','context',new AbortController().signal,usage,diagnostic)).toBe('final code');
    expect(usage).toHaveBeenCalledWith({input:10,output:8,total:18,reasoning:3});
    expect(diagnostic).toHaveBeenCalledWith({messages:1,reasoning:1,textParts:1,refusals:1,other:0});
    expect(JSON.stringify(diagnostic.mock.calls)).not.toContain('sensitive text');
  });
  it('rejects interrupted streams and streamed subscription errors', async () => {
    const failed = new ResponsesClient(async () => 'token', vi.fn<typeof fetch>().mockResolvedValue(stream(event({type:'response.failed',response:{error:{code:'subscription_sharing_usage_limit_exceeded'}}}))));
    await expect(failed.complete('model','x',new AbortController().signal)).rejects.toBeInstanceOf(ApiError);
    const incomplete = new ResponsesClient(async () => 'token', vi.fn<typeof fetch>().mockResolvedValue(stream(event({type:'response.output_text.delta',delta:'partial'}))));
    await expect(incomplete.complete('model','x',new AbortController().signal)).rejects.toThrow('before completion');
  });
  it('propagates cancellation to fetch', async () => {
    const controller = new AbortController();
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted','AbortError')))));
    const client = new ResponsesClient(async () => 'token', fetcher); const promise = client.complete('model','context',controller.signal); await vi.waitFor(() => expect(fetcher).toHaveBeenCalled()); controller.abort(); await expect(promise).rejects.toMatchObject({ name:'AbortError' });
  });
  it('parses split CRLF frames', () => { const p = new SseParser(); expect(p.push('data: {"type":')).toEqual([]); expect(p.push('"ok"}\r\n\r\n')).toEqual(['{"type":"ok"}']); });
});
