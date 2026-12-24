import { useState } from 'react';
import { imageUrl } from '../../shared/rules.ts';
import type { BlindCard, Table } from '../../shared/types.ts';
import { type ReportReason, api } from '../api.ts';
import { complain, toast } from '../store.ts';
import { Dialog } from './Dialog.tsx';

const REASONS: { id: ReportReason; label: string; more: string }[] = [
  { id: 'sensitive', label: 'It’s upsetting or not suitable', more: 'Graphic, sexual or hateful' },
  { id: 'person', label: 'It invades someone’s privacy', more: 'A private person who may not want to be here' },
  { id: 'scan', label: 'It’s a document, not a picture', more: 'A page of text, a form, a chart' },
];

/** Flag a picture. A person checks it later. */
export function Report({ cards, pack, onClose, onDone }: {
  cards: BlindCard[];
  pack?: string;
  onClose: () => void;
  /** Whether it has left the game, and fresh packs if it was in one of them. */
  onDone: (pulled: boolean, table: Table | null) => void;
}) {
  const [chosen, setChosen] = useState<number | null>(cards.length === 1 ? cards[0]!.id : null);
  const [busy, setBusy] = useState(false);
  const send = async (reason: ReportReason) => {
    if (chosen === null || busy) return;
    setBusy(true);
    try {
      const { pulled, table } = await api.report(chosen, reason, pack);
      toast(pulled ? 'Thanks. That picture is out of play until someone checks it.' : 'Thanks. Someone will check it.');
      onDone(pulled, table);
    } catch (error) {
      complain(error);
      setBusy(false);
    }
  };
  return (
    <Dialog title="What’s wrong?" onClose={onClose}>
      {cards.length > 1 && (
        <fieldset className="report-cards">
          <legend>Which picture?</legend>
          {cards.map((card, index) => (
            <label key={card.id}>
              <input type="radio" name="card" checked={chosen === card.id} onChange={() => setChosen(card.id)} />
              <img src={imageUrl(card, 250)} alt={`Picture ${index + 1}`} />
            </label>
          ))}
        </fieldset>
      )}
      <div className="report-reasons">
        {REASONS.map((reason) => (
          <button key={reason.id} type="button" disabled={chosen === null} aria-disabled={busy} onClick={() => send(reason.id)}>
            <strong>{reason.label}</strong>
            <span>{reason.more}</span>
          </button>
        ))}
      </div>
      <p className="fine">
        {pack ? 'The picture leaves the game right away. ' : 'It leaves the game right away, or after a few reports if somebody picked it for Today’s five. '}
        It stays on Wikimedia Commons, which has its own rules.
      </p>
    </Dialog>
  );
}
