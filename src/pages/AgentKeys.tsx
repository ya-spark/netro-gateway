import { type FormEvent, useId, useState } from 'react';
import { call, useLoaded, useWork } from './call.js';
import { Fold } from './Fold.js';
import type { AgentKeyView, GatewayView, OfferedTool } from './views.js';
import { words } from './words.js';

/** The tools of one gateway, to choose from. */
function Choice(props: { gatewayId: string; chosen: string[]; choose(names: string[]): void }) {
  const { gatewayId, chosen, choose } = props;
  const tools = useLoaded<OfferedTool[]>(`/api/gateways/${gatewayId}/offered`);
  if (tools.problem) return <p className="notice">{tools.problem}</p>;
  if (tools.value?.length === 0) return <p className="quiet">{words.noTools}</p>;
  return (
    <fieldset>
      {tools.value?.map(({ name, service, reads }) => (
        <label key={name} className="check">
          <input
            type="checkbox"
            checked={chosen.includes(name)}
            onChange={(event) =>
              choose(
                event.target.checked ? [...chosen, name] : chosen.filter((one) => one !== name),
              )
            }
          />
          <span>
            {name} <span className="quiet">{service}</span>{' '}
            {!reads && <span className="badge">{words.mayChange}</span>}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

/** Whether an agent gets all that only reads, or some tools. */
function Kind({ some, setSome }: { some: boolean; setSome(some: boolean): void }) {
  const group = useId();
  return (
    <fieldset>
      <legend>{words.whatItMayUse}</legend>
      {[false, true].map((value) => (
        <label key={String(value)} className="check">
          <input
            type="radio"
            name={group}
            checked={some === value}
            onChange={() => setSome(value)}
          />
          {value ? words.chosenTools : words.onlyReads}
        </label>
      ))}
    </fieldset>
  );
}

function AgentCard({ agent, reload }: { agent: AgentKeyView; reload(): Promise<void> }) {
  const { id, name, gateway, gatewayId, tools } = agent;
  const [isOpen, setOpen] = useState(false);
  const [some, setSome] = useState(tools !== undefined);
  const [chosen, setChosen] = useState(tools ?? []);
  const { work, problem } = useWork();
  return (
    <Fold title={name} about={`${gateway}: ${tools?.join(', ') ?? words.onlyReads}`}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void work(async () => {
            await call(`/api/agent-keys/${id}`, 'PUT', some ? { tools: chosen } : {});
            setOpen(false);
            await reload();
          });
        }}
      >
        {isOpen && (
          <>
            <Kind some={some} setSome={setSome} />
            {some && <Choice gatewayId={gatewayId} chosen={chosen} choose={setChosen} />}
            <button type="submit" disabled={some && chosen.length === 0}>
              {words.save}
            </button>
          </>
        )}
        {!isOpen && (
          <button type="button" onClick={() => setOpen(true)}>
            {words.changeTools}
          </button>
        )}
        <button
          type="button"
          className="danger"
          onClick={() => {
            if (!confirm(words.removeAgentKey(name))) return;
            void work(async () => {
              await call(`/api/agent-keys/${id}`, 'DELETE');
              await reload();
            });
          }}
        >
          {words.cancelKey}
        </button>
        {problem && <p className="notice">{problem}</p>}
      </form>
    </Fold>
  );
}

function AddAgent({ gateways, reload }: { gateways: GatewayView[]; reload(): Promise<void> }) {
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<string>();
  const [some, setSome] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [key, setKey] = useState<string>();
  const { work, problem } = useWork();
  const gatewayId = picked ?? gateways[0]?.id ?? '';

  function add(event: FormEvent) {
    event.preventDefault();
    setKey(undefined);
    void work(async () => {
      const made = await call<{ key: string }>('/api/agent-keys', 'POST', {
        name,
        gatewayId,
        ...(some && { tools: chosen }),
      });
      setKey(made.key);
      setName('');
      setChosen([]);
      setSome(false);
      await reload();
    });
  }

  return (
    <Fold title={words.addAgentKey}>
      <form onSubmit={add}>
        <label>
          {words.agentName}
          <input
            required
            maxLength={60}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label>
          {words.whichGateway}
          <select
            value={gatewayId}
            onChange={(event) => {
              setPicked(event.target.value);
              setChosen([]);
            }}
          >
            {gateways.map((gateway) => (
              <option key={gateway.id} value={gateway.id}>
                {gateway.name}
              </option>
            ))}
          </select>
        </label>
        <Kind some={some} setSome={setSome} />
        {some && <Choice gatewayId={gatewayId} chosen={chosen} choose={setChosen} />}
        <button type="submit" disabled={some && chosen.length === 0}>
          {words.makeKey}
        </button>
        {problem && <p className="notice">{problem}</p>}
      </form>
      {key && (
        <div role="status" className="notice">
          <p>{words.keyOnce}</p>
          <pre>{key}</pre>
          <p>
            {words.keyHow} <code>Authorization: Bearer …</code>
          </p>
        </div>
      )}
    </Fold>
  );
}

/** The agents that connect over the network. Only for a program that lets them. */
export function AgentKeys() {
  const agents = useLoaded<{ url: string; agents: AgentKeyView[] }>('/api/agent-keys');
  const gateways = useLoaded<GatewayView[]>('/api/gateways');
  const wrong = agents.problem ?? gateways.problem;
  return (
    <>
      <h2>{words.agentKeys}</h2>
      <p className="quiet">{words.agentKeysNote}</p>
      {wrong && <p className="notice">{wrong}</p>}
      {agents.value && (
        <p>
          {words.connectTo} <code>{agents.value.url}</code>
        </p>
      )}
      {agents.value?.agents.length === 0 && <p className="quiet">{words.noAgentKeys}</p>}
      {agents.value?.agents.map((agent) => (
        <AgentCard key={agent.id} agent={agent} reload={agents.reload} />
      ))}
      {gateways.value && <AddAgent gateways={gateways.value} reload={agents.reload} />}
    </>
  );
}
