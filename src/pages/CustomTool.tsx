import { type KeyboardEvent, useMemo, useState } from 'react';
import { call, useWork } from './call.js';
import { at, Back, Problem } from './host.js';
import type { All } from './OneGateway.js';
import { sampleInput } from './sample.js';
import type { GatewayView, PythonToolView, ToolEffect } from './views.js';
import { words } from './words.js';

const example = `def run(name: str, times: int = 1) -> str:
    """Greets someone by name."""
    return " ".join([f"Hello {name}!"] * times)
`;

interface Tested {
  value?: unknown;
  problem?: string;
  printed: string;
}

/** Tab indents, as in an editor. After Escape it leaves the field again, for the keyboard. */
function indent(event: KeyboardEvent<HTMLTextAreaElement>, change: (code: string) => void) {
  const field = event.currentTarget;
  if (event.key === 'Escape') field.dataset.leave = 'yes';
  else if (event.key !== 'Tab' || event.shiftKey) delete field.dataset.leave;
  else if (!field.dataset.leave) {
    event.preventDefault();
    field.setRangeText('    ', field.selectionStart, field.selectionEnd, 'end');
    change(field.value);
  }
}

function Result({ tested }: { tested: Tested }) {
  const { value, problem, printed } = tested;
  return (
    <div role="status">
      {problem ? (
        <p className="notice">{problem}</p>
      ) : (
        <>
          <p>{words.gaveBack}</p>
          <pre>{typeof value === 'string' ? value : JSON.stringify(value ?? null, null, 2)}</pre>
        </>
      )}
      {printed && (
        <>
          <p>{words.printed}</p>
          <pre>{printed}</pre>
        </>
      )}
    </div>
  );
}

/** Where a tool in Python is written, tried and put live. Without one, it is for a new one. */
export function CustomTool(props: {
  tool: PythonToolView | undefined;
  gateway: GatewayView;
  all: All;
  /** Hears the name of a new one, before its own address opens. */
  onMade(name: string): void;
}) {
  const { tool, gateway, all, onMade } = props;
  const [name, setName] = useState(tool?.name ?? '');
  const [code, setCode] = useState(tool?.code ?? example);
  const [effect, setEffect] = useState<ToolEffect>(tool?.effect ?? 'run');
  const sample = useMemo(() => sampleInput(code), [code]);
  /** What the person wrote. Until then, the sample follows the code. */
  const [ownInput, setOwnInput] = useState<string>();
  const input = ownInput ?? sample;
  const [busy, setBusy] = useState(false);
  const [tested, setTested] = useState<Tested>();
  const [done, setDone] = useState<string>();
  const { work, problem } = useWork();
  const path = `/api/python-tools/${encodeURIComponent(name.trim())}`;
  const isUnsaved = tool !== undefined && (tool.code !== code || tool.effect !== effect);

  const act = (run: () => Promise<unknown>) => {
    setDone(undefined);
    setBusy(true);
    void work(run).finally(() => setBusy(false));
  };
  const save = () => call(path, 'PUT', { code, effect, isNew: !tool });
  /** A new one has an address of its own from now on. */
  const open = () => {
    if (tool) return;
    onMade(name.trim());
    location.replace(at(gateway.id, 'custom', name.trim()));
  };
  const test = () =>
    act(async () => {
      setTested(undefined);
      let given: unknown;
      try {
        given = JSON.parse(input);
      } catch {
        throw new Error(words.badInput);
      }
      const place = `/api/python-tools/${encodeURIComponent(name.trim() || 'new_tool')}`;
      setTested(await call<Tested>(`${place}/test`, 'POST', { code, input: given }));
    });
  const deploy = () =>
    act(async () => {
      await save();
      try {
        await call(`${path}/deploy?gatewayId=${encodeURIComponent(gateway.id)}`, 'POST');
        setDone(words.deployed(gateway.name));
      } finally {
        await all.reload();
        open();
      }
    });

  return (
    <section className="wide">
      <Back to={at(gateway.id)}>{gateway.name}</Back>
      <h1>
        {tool?.name ?? words.addCustomTool}{' '}
        {tool && (
          <span className={tool.isLive ? 'badge good' : 'badge'}>
            {tool.isLive ? (tool.isChanged ? words.liveChanged : words.live) : words.draft}
          </span>
        )}
      </h1>
      <p className="quiet">{words.customNote}</p>
      <p className="notice">{words.customWarning}</p>
      {!all.hasPython && <p className="notice">{words.noPython}</p>}
      <form
        id="custom-tool"
        className="split"
        onSubmit={(event) => {
          event.preventDefault();
          act(async () => {
            await save();
            setDone(words.saved);
            await all.reload();
            open();
          });
        }}
      >
        <div className="card">
          {!tool && (
            <label>
              {words.toolName}
              <input
                required
                maxLength={40}
                pattern="[a-z][a-z0-9_]*"
                autoComplete="off"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
          )}
          <label>
            {words.toolCode}
            <textarea
              required
              className="code"
              rows={18}
              spellCheck={false}
              value={code}
              onKeyDown={(event) => indent(event, setCode)}
              onChange={(event) => setCode(event.target.value)}
            />
          </label>
          <p className="quiet">{words.toolCodeNote}</p>
          <label>
            {words.whatItDoes}
            <select
              value={effect}
              onChange={(event) => setEffect(event.target.value as ToolEffect)}
            >
              {Object.entries(words.toolEffects).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="card">
          <h2>{words.test}</h2>
          <label>
            {words.testInput}
            <textarea
              className="code"
              rows={Math.min(12, Math.max(4, input.split('\n').length))}
              spellCheck={false}
              value={input}
              onChange={(event) => setOwnInput(event.target.value)}
            />
          </label>
          {input === sample && <p className="quiet">{words.sampleNote}</p>}
          <button type="button" disabled={busy} onClick={test}>
            {busy ? words.testing : words.runTest}
          </button>
          {input !== sample && (
            <button
              type="button"
              className="second"
              disabled={busy}
              onClick={() => setOwnInput(undefined)}
            >
              {words.useSample}
            </button>
          )}
          <h3>{words.output}</h3>
          {tested ? <Result tested={tested} /> : <p className="quiet">{words.noOutput}</p>}
        </div>
      </form>
      <div className="card">
        <button
          type="button"
          className="primary"
          disabled={busy}
          onClick={() => {
            // The name and the code have to be there, as for saving.
            const form = document.getElementById('custom-tool') as HTMLFormElement;
            if (form.reportValidity()) deploy();
          }}
        >
          {tool?.isLive ? words.deployAgain : words.deploy}
        </button>
        <button type="submit" form="custom-tool" className="second" disabled={busy}>
          {words.saveDraft}
        </button>
        {tool?.isLive && (
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              act(async () => {
                await call(`${path}/withdraw`, 'POST');
                await all.reload();
              })
            }
          >
            {words.withdraw}
          </button>
        )}
        {tool && (
          <button
            type="button"
            className="danger"
            disabled={busy}
            onClick={() => {
              if (!confirm(words.confirmDelete(tool.name))) return;
              act(async () => {
                await call(path, 'DELETE');
                location.hash = at(gateway.id);
                await all.reload();
              });
            }}
          >
            {words.forget}
          </button>
        )}
        {isUnsaved && !done && <span className="quiet">{words.unsaved}</span>}
        {done && <span role="status">{done}</span>}
        <Problem text={problem} />
      </div>
    </section>
  );
}
