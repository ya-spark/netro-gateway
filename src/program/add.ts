import { GatewayFailure } from '../failure.js';
import { otherGateways } from '../known/index.js';
import { serviceAt } from '../others.js';
import { readService, type Service } from '../services.js';

const invalid = (message: string) => new GatewayFailure('invalid', message);

function idFor(name: string, services: Service[], kind?: string): string {
  const id = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  if (id === '') throw invalid('The name needs a letter or a number.');
  const taken = [...services, ...otherGateways.filter((one) => one.id !== kind)];
  if (taken.some((one) => one.id === id)) {
    throw invalid(`There is already a service called "${name}". Choose another name.`);
  }
  return id;
}

/** Describes an MCP server on the web that the person adds. */
export function serverAt(
  name: string,
  url: string,
  signIn: Service['signIn'],
  services: Service[],
): Service {
  const id = idFor(name, services);
  return readService({ id, name, description: url, server: { url }, ...(signIn && { signIn }) });
}

/** Describes someone else's gateway, such as n8n. */
export function otherAt(kind: string, name: string, address: string, services: Service[]): Service {
  const other = otherGateways.find(({ id }) => id === kind);
  if (!other) throw invalid('That kind of gateway is not known here.');
  return { ...serviceAt(other, address, idFor(name, services, kind)), name };
}
