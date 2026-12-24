/** Draws one picture for a link on a thread of its own, hands it over, and is done. */
import { parentPort, workerData } from 'node:worker_threads';
import { drawPoster } from './poster.ts';

const { art, files } = workerData as { art: Uint8Array; files: Uint8Array[] };
parentPort!.postMessage(drawPoster(art, files));
