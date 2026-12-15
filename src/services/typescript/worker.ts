import * as path from 'node:path';
import { parentPort, workerData } from 'node:worker_threads';
import { checkInsertion, type CheckInput } from './check.js';

parentPort?.postMessage(checkInsertion(workerData as CheckInput, path.join(__dirname, 'ts-libs')));
