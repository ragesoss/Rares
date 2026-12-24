import { type ReactNode, useEffect, useRef } from 'react';
import { Icons } from '../art/Marks.tsx';

/** A native dialog: focus, Escape and the backdrop come for free. */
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
  return (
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
    </dialog>
  );
}
