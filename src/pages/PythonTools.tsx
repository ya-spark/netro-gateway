import { type KeyboardEvent, useState } from 'react';
import { call, useLoaded, useWork } from './call.js';
import { Fold } from './Fold.js';
import type { PythonToolView, ToolEffect } from './views.js';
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

/** One tool, or an empty form for a new one. */
function ToolCard({ tool, reload }: { tool?: PythonToolView; reload(): Promise<void> }) {
  const [name, setName] = useState(tool?.name ?? '');
  const [code, setCode] = useState(tool?.code ?? example);
  const [effect, setEffect] = useState<ToolEffect>(tool?.effect ?? 'run');
  const [input, setInput] = useState(tool ? '{}' : '{"name": "Ada"}');
  const [busy, setBusy] = useState(false);
  const [tested, setTested] = useState<Tested>();
  const [done, setDone] = useState<string>();
  const { work, problem } = useWork();
  const path = `/api/python-tools/${encodeURIComponent(name.trim())}`;

  const act = (run: () => Promise<unknown>) => {
    setDone(undefined);
    setTested(undefined);
    setBusy(true);
    void work(run).finally(() => setBusy(false));
  };
  const save = async () => {
    await call(path, 'PUT', { code, effect, isNew: !tool });
    if (!tool) {
      setName('');
      setCode(example);
    }
  };

  return (
    <Fold
      title={
        <>
          {tool?.name ?? words.newTool}
          {tool && (
            <span className={tool.isLive ? 'badge good' : 'badge'}>
              {tool.isLive ? words.live : words.draft}
            </span>
          )}
        </>
      }
      about={tool?.isChanged && words.changedSince}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          act(async () => {
            await save();
            setDone(words.savedTool);
            await reload();
          });
        }}
      >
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
            rows={12}
            spellCheck={false}
            value={code}
            onKeyDown={(event) => indent(event, setCode)}
            onChange={(event) => setCode(event.target.value)}
          />
        </label>
        <p className="quiet">{words.toolCodeNote}</p>
        <label>
          {words.whatItDoes}
          <select value={effect} onChange={(event) => setEffect(event.target.value as ToolEffect)}>
            {Object.entries(words.toolEffects).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          {words.testInput}
          <textarea
            className="code"
            rows={2}
            spellCheck={false}
            value={input}
            onChange={(event) => setInput(event.target.value)}
          />
        </label>
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            act(async () => {
              let given: unknown;
              try {
                given = JSON.parse(input);
              } catch {
                throw new Error(words.badInput);
              }
              const at = `/api/python-tools/${encodeURIComponent(name.trim() || 'new_tool')}`;
              setTested(await call<Tested>(`${at}/test`, 'POST', { code, input: given }));
            })
          }
        >
          {busy ? words.testing : words.test}
        </button>
        <button type="submit" disabled={busy}>
          {words.save}
        </button>
        {tool && (
          <>
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() =>
                act(async () => {
                  await save();
                  try {
                    await call(`${path}/deploy`, 'POST');
                    setDone(`${words.deployed} ${words.deployedNote}`);
                  } finally {
                    await reload();
                  }
                })
              }
            >
              {tool.isLive ? words.deployAgain : words.deploy}
            </button>
            {tool.isLive && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  act(async () => {
                    await call(`${path}/withdraw`, 'POST');
                    await reload();
                  })
                }
              >
                {words.withdraw}
              </button>
            )}
            <button
              type="button"
              className="danger"
              disabled={busy}
              onClick={() => {
                if (!confirm(words.confirmDelete(tool.name))) return;
                act(async () => {
                  await call(path, 'DELETE');
                  await reload();
                });
              }}
            >
              {words.forget}
            </button>
          </>
        )}
        {problem && <p className="notice">{problem}</p>}
        {done && <p role="status">{done}</p>}
        {tested && (
          <div role="status">
            {tested.problem ? (
              <p className="notice">{tested.problem}</p>
            ) : (
              <>
                <p>{words.gaveBack}</p>
                <pre>
                  {typeof tested.value === 'string'
                    ? tested.value
                    : JSON.stringify(tested.value ?? null, null, 2)}
                </pre>
              </>
            )}
            {tested.printed && (
              <>
                <p>{words.printed}</p>
                <pre>{tested.printed}</pre>
              </>
            )}
          </div>
        )}
      </form>
    </Fold>
  );
}

/** Tools that the person writes. Only for a program that can run them. */
export function PythonTools() {
  const loaded = useLoaded<{ hasPython: boolean; tools: PythonToolView[] }>('/api/python-tools');
  return (
    <>
      <h2>{words.pythonTools}</h2>
      <p className="quiet">{words.pythonNote}</p>
      {loaded.problem && <p className="notice">{loaded.problem}</p>}
      {loaded.value && !loaded.value.hasPython && <p className="notice">{words.noPython}</p>}
      {loaded.value?.tools.map((tool) => (
        <ToolCard key={tool.name} tool={tool} reload={loaded.reload} />
      ))}
      {loaded.value && <ToolCard reload={loaded.reload} />}
    </>
  );
}
