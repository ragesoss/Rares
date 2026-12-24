import { type ComponentProps, useEffect, useRef } from 'react';

/** A screen that takes over while a pack is open. The site underneath is inert until it closes. */
export function Room({ label, ...rest }: ComponentProps<'div'> & { label: string }) {
  const room = useRef<HTMLDivElement>(null);
  useEffect(() => room.current?.focus({ preventScroll: true }), []);
  return <div ref={room} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} {...rest} />;
}
