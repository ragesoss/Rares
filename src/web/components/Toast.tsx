import { useStore } from '../store.ts';

/** A short message at the bottom of the screen. Dialogs bring their own, because an open one covers everything outside it. */
export function Toast() {
  const { toast } = useStore();
  return <div className="toast" role="status" data-on={toast ? true : undefined}>{toast?.text}</div>;
}
