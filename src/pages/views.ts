/**
 * What the pages ask for, at these addresses. Whoever shows them has to answer there:
 *
 * - `GET /api/servers`, `GET /api/gateways` and `GET /api/other-gateways`
 * - `PUT /api/gateways` and `DELETE /api/gateways/:id`
 * - `POST /api/other-gateways`, `POST /api/servers` and `DELETE /api/servers/:id`
 * - `PUT /api/servers/:id/account-key`, `/key`, `/app` and `/effect`
 * - `POST /api/servers/:id/sign-in`, `/disconnect` and `/check`, and `GET /api/servers/:id/saved`
 * - `GET` and `POST /api/agent-keys`, `DELETE /api/agent-keys/:id` and
 *   `GET /api/gateways/:id/offered`, only for `AgentKeys`
 * - `/api/python-tools`, for the tools that the person writes. `/deploy?gatewayId=` switches a new
 *   one on in that gateway
 */
export type ToolEffect = 'read' | 'change' | 'run' | 'erase';

/** Something with tools that a gateway can have. */
export interface ServerView {
  id: string;
  name: string;
  description: string;
  /** True for an MCP server that the person added. */
  added: boolean;
  /** Which kind of other gateway it is, if it is one. */
  otherGateway?: string;
  /** The name of the tool in Python that it is, if it is one. */
  customTool?: string;
  tools: { name: string; description: string; effect?: ToolEffect }[];
  problem?: string;
  /** For one that needs an account. */
  signIn?: {
    /** With "ask", the server says itself where to sign in, and may not need it at all. */
    kind: 'oauth' | 'key' | 'ask';
    hasKey: boolean;
    connected: boolean;
    setupUrl?: string;
  };
}

export interface GatewayView {
  id: string;
  name: string;
  tools: { pluginId: string; signInId?: string }[];
  /** The one that is there from the start, which cannot be deleted. */
  isDefault: boolean;
}

export interface OtherView {
  id: string;
  name: string;
  description: string;
  /** An address as a person would type it. */
  example: string;
}

/** An agent of the product itself, which is linked to gateways. */
export interface AgentView {
  id: string;
  name: string;
  gatewayIds: string[];
}

/** An agent that connects over the network, with a key of its own. */
export interface AgentKeyView {
  id: string;
  name: string;
  gatewayId: string;
  gateway: string;
  /** Without this, it can use what only reads. */
  tools?: string[];
}

/** What a gateway offers now. */
export interface OfferedTool {
  name: string;
  service: string;
  description: string;
  /** Whether it is known to only read. */
  reads: boolean;
}

/** A tool that the person writes in Python. */
export interface PythonToolView {
  name: string;
  /** What a gateway has of it, once it has been live. */
  serverId?: string;
  code: string;
  effect: ToolEffect;
  /** Whether agents can use it now. */
  isLive: boolean;
  /** What is saved is not yet what agents use. */
  isChanged: boolean;
}
