/**
 * Fingers are quicker than eyes. The second tap of a double tap, or a key held down a little too long, was
 * meant for what was there a moment ago and not for whatever has taken its place, so it doesn't count.
 */

/** Nobody reads something new and makes up their mind in less than this. */
const ECHO_MS = 450;
/** How far a finger wanders between two taps. */
const NEAR = 40;

interface Press {
  at: number;
  x: number;
  y: number;
  /** Made with a key, so that it has no place of its own. */
  typed: boolean;
  thing: Element | null;
  meaning: string;
}

let last: Press | null = null;

/** What a control does, as far as anybody can tell. The same button can be about somebody else a moment later: that's what `data-about` is for. */
const meaningOf = (thing: Element | null): string =>
  thing ? [thing.getAttribute('aria-label'), thing.getAttribute('data-about'), thing.textContent].join('|') : '';

const isNear = (a: Press, b: Press) => (a.typed && b.typed) || Math.hypot(a.x - b.x, a.y - b.y) < NEAR;
/** A tap on a label comes with a second one, on whatever it belongs to. */
const isSameTap = (before: Element | null, target: EventTarget | null) => before instanceof HTMLLabelElement && before.control === target;

/** Has to hear about a click before anybody else does, so call it before anything is drawn. */
export function keepSteady(): void {
  addEventListener('click', (event) => {
    if (!event.isTrusted) return;
    const thing = event.target instanceof Element ? event.target.closest('button, a, label, input, select, textarea') : null;
    const press: Press = { at: event.timeStamp, x: event.clientX, y: event.clientY, typed: event.detail === 0, thing, meaning: meaningOf(thing) };
    const echo = last !== null && press.at - last.at < ECHO_MS && isNear(last, press) && press.meaning !== last.meaning && !isSameTap(last.thing, event.target);
    if (!echo) return void (last = press);
    event.preventDefault();
    event.stopImmediatePropagation();
  }, { capture: true });

  addEventListener('keydown', (event) => {
    // Whoever has pressed something else in between knows where they are.
    if (event.key !== 'Enter' && event.key !== ' ') last = null;
    else if (event.repeat && event.key === 'Enter' && !(event.target instanceof HTMLTextAreaElement)) event.preventDefault();
  }, { capture: true });
}
