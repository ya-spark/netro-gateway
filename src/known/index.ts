import type { Service } from '../services.js';
import { googleServices } from './google.js';

export * from './google.js';

/** Services that are ready to connect. Each tool was looked at by hand. */
export const knownServices: Service[] = [...googleServices];
