import { type ReactNode, type RefObject, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Icons } from '../art/Marks.tsx';
import { Toast } from './Toast.tsx';

/** Opens it, and closes it before it goes away, because that's what puts the focus back where it was. */
export function useOpenDialog(dialog: RefObject<HTMLDialogElement | null>): void {
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
}
/** Word of a dialog closing comes a little late, when it can be gone altogether. */
export const isClosed = (dialog: HTMLDialogElement | null): boolean => dialog !== null && !dialog.open;

/** A native dialog: focus, Escape and the backdrop come for free. It hangs off the body, so an open pack's colors don't rub off on it. */
export function Dialog({ title, onClose, children, wide = false }: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  /** Whoever selects some words and lets go out there doesn't mean to leave. */
  const pressedOutside = useRef(false);
  useOpenDialog(dialog);
  return createPortal(
    <dialog
      ref={dialog}
      className={wide ? 'dialog dialog-wide' : 'dialog'}
      aria-label={title}
      onClose={() => isClosed(dialog.current) && onClose()}
      onPointerDown={(event) => void (pressedOutside.current = event.target === dialog.current)}
      onClick={(event) => event.target === dialog.current && pressedOutside.current && dialog.current?.close()}
    >
      <div className="dialog-body">
        <header>
          <h2>{title}</h2>
          <button type="button" className="icon-button" onClick={() => dialog.current?.close()} aria-label="Close">
            <Icons.Close />
          </button>
        </header>
        {children}
      </div>
      <Toast />
    </dialog>,
    document.body,
  );
}
