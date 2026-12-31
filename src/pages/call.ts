import { useCallback, useEffect, useRef, useState } from 'react';
import { words } from './words.js';

/** Calls whoever shows the page. A refusal comes back as an error with words for the person. */
export async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method,
    ...(body !== undefined && {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  }).catch(() => {
    throw new Error(words.unreachable);
  });
  const reply = (await response.json().catch(() => ({}))) as T & { message?: string };
  if (!response.ok) throw new Error(reply.message ?? words.failed);
  return reply;
}

/** Loads something, and again when asked. */
export function useLoaded<T>(path: string) {
  const [value, setValue] = useState<{ path: string; value: T }>();
  const [problem, setProblem] = useState<string>();
  const asked = useRef(0);
  const shown = useRef(0);
  const reload = useCallback(async () => {
    const turn = ++asked.current;
    // An answer that took longer than a later one is old news.
    const isOld = () => turn < shown.current;
    try {
      const value = await call<T>(path);
      if (isOld()) return;
      shown.current = turn;
      setValue({ path, value });
      setProblem(undefined);
    } catch (error) {
      if (!isOld()) setProblem((error as Error).message);
    }
  }, [path]);
  useEffect(() => {
    void reload();
  }, [reload]);
  // What was loaded for another address is not shown for this one.
  return { value: value?.path === path ? value.value : undefined, problem, reload };
}

/** Runs what a button does, and keeps what went wrong to show it. */
export function useWork() {
  const [problem, setProblem] = useState<string>();
  const work = async (run: () => Promise<unknown>) => {
    setProblem(undefined);
    try {
      await run();
    } catch (error) {
      setProblem((error as Error).message);
    }
  };
  return { work, problem };
}
