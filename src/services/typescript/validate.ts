import * as path from 'node:path';
import { Worker } from 'node:worker_threads';
import type { CheckInput } from './check.js';

export function validateTypeScript(input: CheckInput, signal: AbortSignal): Promise<number[] | undefined> {
  if (signal.aborted) return Promise.resolve(undefined);
  return new Promise(resolve => {
    const worker = new Worker(path.join(__dirname, 'typescript-check.js'), { workerData: input });
    let finished = false;
    const finish = (errors?: number[]) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      void worker.terminate().catch(() => undefined);
      resolve(errors);
    };
    const abort = () => finish();
    const timer = setTimeout(abort, 8000);
    worker.once('message', (errors: number[]) => finish(errors));
    worker.once('error', abort);
    worker.once('exit', abort);
    signal.addEventListener('abort', abort, { once: true });
  });
}
