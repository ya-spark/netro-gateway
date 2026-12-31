import { createContext, type ReactNode, useContext } from 'react';
import type { AgentView } from './views.js';
import { words } from './words.js';

/** What differs between the products that show these pages. */
export interface HostOptions {
  /** The product's own agents, if it has any. */
  agents?: AgentView[] | undefined;
  /** The page of one of them. */
  linkTo?: ((agentId: string) => string) | undefined;
  /** Whether an MCP server can also be a command on this computer. */
  commands?: boolean | undefined;
  /** Where the person says what agents may do without asking, if there is such a page. */
  permissions?: string | undefined;
  /** The steps to get what a service needs, laid out, if there are any. */
  guide?: ((serviceId: string) => ReactNode) | undefined;
}

export const Host = createContext<HostOptions>({});

/** The steps to get an account or key, closed until the person wants them. */
export function Guide({ id }: { id: string }) {
  const steps = useContext(Host).guide?.(id);
  if (!steps) return null;
  return (
    <details className="guide">
      <summary>{words.stepByStep}</summary>
      {steps}
    </details>
  );
}

/** Where the pages are, after the "#". */
export const at = (...path: string[]) =>
  `#/${['gateways', ...path.map(encodeURIComponent)].join('/')}`;

/** The way back, above the title of a page. */
export const Back = ({ to, children }: { to: string; children: ReactNode }) => (
  <a className="back" href={to}>
    ‹ {children}
  </a>
);

export const Problem = ({ text }: { text: string | undefined }) =>
  text ? (
    <p className="notice" role="alert">
      {text}
    </p>
  ) : null;
