import type { OtherGateway } from '../others.js';
import type { Service } from '../services.js';
import { github } from './github.js';
import { googleServices } from './google.js';
import { n8n } from './n8n.js';

export * from './github.js';
export * from './google.js';
export * from './n8n.js';

/** Services that are ready to connect. Each tool was looked at by hand. */
export const knownServices: Service[] = [...googleServices, github];

/** Gateways of others that can be used beside our own. To add one, describe it and list it here. */
export const otherGateways: OtherGateway[] = [n8n];
