import { type DependencyList, type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ApiError } from './api.ts';
import { complain, messageOf } from './store.ts';

/** Load something when the inputs change, ignoring answers that arrive after they have changed again. */
export function useLoad<T>(load: () => Promise<T>, inputs: DependencyList) {
  const [data, setData] = useState<T | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const turn = useRef(0);
  const run = useCallback(() => {
    const mine = ++turn.current;
    setProblem(null);
    load().then(
      (value) => mine === turn.current && setData(value),
      (error: unknown) => {
        if (mine !== turn.current) return;
        setProblem(messageOf(error));
        // This also starts them afresh, so that trying again works.
        if (error instanceof ApiError && error.status === 401) complain(error);
      },
    );
  }, inputs);
  useEffect(() => {
    setData(null);
    run();
    return () => void turn.current++;
  }, [run]);
  return { data, setData, problem, retry: run };
}

/** Look again at something that others change: now and then while it's on the screen, and as soon as somebody comes back to it. */
export function useLookAgain(look: () => void, every = 30_000): void {
  const latest = useRef(look);
  latest.current = look;
  useEffect(() => {
    let at = Date.now();
    const lookAfter = (age: number) => {
      if (document.visibilityState !== 'visible' || Date.now() - at < age) return;
      at = Date.now();
      latest.current();
    };
    const timer = setInterval(() => lookAfter(every / 2), every);
    const back = () => lookAfter(5_000);
    document.addEventListener('visibilitychange', back);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', back);
    };
  }, [every]);
}

/** How much room an element has, measured before anything is drawn in it. */
export function useSize(element: RefObject<HTMLElement | null>): { width: number; height: number } | null {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const node = element.current;
    if (!node) return;
    const measure = () => setSize((before) => {
      const { clientWidth: width, clientHeight: height } = node;
      return before?.width === width && before.height === height ? before : { width, height };
    });
    measure();
    const watcher = new ResizeObserver(measure);
    watcher.observe(node);
    return () => watcher.disconnect();
  }, []);
  return size;
}

/** The time, refreshed often enough for a countdown in minutes. */
export function useNow(every = 20_000): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(timer);
  }, [every]);
  return now;
}

export function useTitle(title: string): void {
  useEffect(() => {
    document.title = title === 'Rare Commons' ? title : `${title} — Rare Commons`;
  }, [title]);
}
