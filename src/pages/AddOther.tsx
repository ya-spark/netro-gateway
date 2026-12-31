import { type FormEvent, useContext, useState } from 'react';
import { call, useWork } from './call.js';
import { Fold } from './Fold.js';
import { at, Guide, Host } from './host.js';
import type { GatewayView, OtherView } from './views.js';
import { words } from './words.js';

/** Adds a gateway that someone else makes. Which ones there are comes from the server. */
export function AddOther(props: { other: OtherView; reload(): Promise<void> }) {
  const { other, reload } = props;
  const { agents = [] } = useContext(Host);
  const main = agents[0]?.id;
  const [name, setName] = useState(other.name);
  const [url, setUrl] = useState('');
  const [chosen, setChosen] = useState<Record<string, boolean>>({});
  const { work, problem } = useWork();
  const isChosen = (id: string) => chosen[id] ?? id === main;

  function add(event: FormEvent) {
    event.preventDefault();
    void work(async () => {
      await call('/api/other-gateways', 'POST', {
        otherGateway: other.id,
        name,
        url,
        agentIds: agents.map(({ id }) => id).filter(isChosen),
      });
      await reload();
      // It has a gateway of its own now, where the account is connected.
      const all = await call<GatewayView[]>('/api/gateways');
      const made = all.findLast((gateway) => gateway.name === name.trim());
      location.hash = made ? at(made.id) : at();
    });
  }

  return (
    <Fold title={other.name} about={other.description}>
      <Guide id={other.id} />
      <form onSubmit={add}>
        <label>
          {words.gatewayName}
          <input
            required
            maxLength={60}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label>
          {words.otherAddress(other.name)}
          <input
            required
            autoComplete="off"
            placeholder={other.example}
            value={url}
            onChange={(event) => setUrl(event.target.value)}
          />
        </label>
        {agents.length > 0 && (
          <fieldset>
            <legend>{words.otherAgents}</legend>
            {agents.map(({ id, name: agentName }) => (
              <label key={id} className="check">
                <input
                  type="checkbox"
                  checked={isChosen(id)}
                  onChange={(event) => setChosen({ ...chosen, [id]: event.target.checked })}
                />
                {agentName}
              </label>
            ))}
          </fieldset>
        )}
        <button type="submit">{words.addOther(other.name)}</button>
        {problem && <p className="notice">{problem}</p>}
      </form>
    </Fold>
  );
}
