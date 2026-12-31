import { type FormEvent, useContext, useState } from 'react';
import { call, useWork } from './call.js';
import { at, Back, Host } from './host.js';
import type { GatewayView } from './views.js';
import { words } from './words.js';

/** Splits a command as a terminal does, so that a part in quotes stays whole. */
const parts = (text: string) =>
  (text.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((part) => part.replace(/^(["'])(.*)\1$/, '$2'));

/** Adds an MCP server to a gateway, and goes on to its page. */
export function AddServer({ gateway, reload }: { gateway: GatewayView; reload(): Promise<void> }) {
  const [name, setName] = useState('');
  const [where, setWhere] = useState('');
  const { work, problem } = useWork();
  const { commands = false } = useContext(Host);

  function add(event: FormEvent) {
    event.preventDefault();
    void work(async () => {
      const [command, ...args] = parts(where);
      const { id } = await call<{ id: string }>(
        '/api/servers',
        'POST',
        !commands || /^https?:\/\//.test(where)
          ? { name, url: where.trim() }
          : { name, command, args },
      );
      try {
        await call('/api/gateways', 'PUT', {
          id: gateway.id,
          name: gateway.name,
          tools: [...gateway.tools, { pluginId: id }],
        });
      } finally {
        await reload();
      }
      location.hash = at(gateway.id, 'tool', id);
    });
  }

  return (
    <section>
      <Back to={at(gateway.id)}>{gateway.name}</Back>
      <h1>{words.addServer}</h1>
      <p className="quiet">{words.mcpServersNote}</p>
      <form className="card" onSubmit={add}>
        <p className="quiet">{commands ? words.serverWarning : words.serverWebWarning}</p>
        <label>
          {words.serverName}
          <input
            required
            maxLength={60}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label>
          {commands ? words.serverWhere : words.serverAddress}
          <input
            required
            type={commands ? 'text' : 'url'}
            value={where}
            onChange={(event) => setWhere(event.target.value)}
          />
        </label>
        <button type="submit">{words.add}</button>
        {problem && <p className="notice">{problem}</p>}
      </form>
    </section>
  );
}
