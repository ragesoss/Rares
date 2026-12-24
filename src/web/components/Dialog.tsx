import { type ReactNode, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Icons } from '../art/Marks.tsx';
import { Toast } from './Toast.tsx';

/** A native dialog: focus, Escape and the backdrop come for free. It hangs off the body, so an open pack's colors don't rub off on it. */
export function Dialog({ title, onClose, children, wide = false }: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return createPortal(
    <dialog
      ref={dialog}
      className={wide ? 'dialog dialog-wide' : 'dialog'}
      aria-label={title}
      onClose={onClose}
      onClick={(event) => event.target === dialog.current && dialog.current?.close()}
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
