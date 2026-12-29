import { GatewayFailure } from './failure.js';
import type { Service, ToolFacts } from './services.js';

/** One way into another gateway. */
export interface Way {
  /** What its address has after the part that differs from person to person. */
  path: string;
  /** Asked for when signing in. Otherwise it is everything the gateway names. */
  scopes?: string[];
  /** The only tools that are offered. Without this it is all of them, and none is checked. */
  tools?: Record<string, ToolFacts>;
}

/**
 * A gateway that someone else makes, such as n8n, which a person runs or has an account with. It
 * is an MCP server, but each person has their own address for it.
 */
export interface OtherGateway {
  /** Never changes. */
  id: string;
  name: string;
  description: string;
  /** An address as a person would give it. */
  example: string;
  /** The first is used for an address that has none of these paths. */
  ways: [Way, ...Way[]];
}

/** What to connect to for the address that a person gave. */
export function serviceAt(
  { ways, name, description }: OtherGateway,
  address: string,
  id: string,
): Service & { server: { url: string } } {
  const url = URL.parse(address.trim());
  if (!url || !/^https?:$/.test(url.protocol) || url.username !== '' || url.password !== '') {
    throw new GatewayFailure('invalid', 'Give a web address that starts with http:// or https://.');
  }
  url.hash = '';
  let way = ways.find(({ path }) => url.pathname.includes(path));
  if (!way) {
    way = ways[0];
    url.search = '';
    url.pathname = url.pathname.replace(/\/+$/, '') + way.path;
  }
  const { scopes, tools } = way;
  return {
    id,
    name,
    description,
    server: { url: url.href },
    signIn: { ask: true, ...(scopes && { scopes }) },
    ...(tools && { tools, onlyThese: true }),
  };
}
