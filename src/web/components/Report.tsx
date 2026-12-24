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

/** Flag a picture. It leaves play at once; a person checks it later. */
export function Report({ cards, pack, onClose, onDone }: {
  cards: BlindCard[];
  pack?: string;
  onClose: () => void;
  onDone: (table: Table) => void;
}) {
  const [chosen, setChosen] = useState<number | null>(cards.length === 1 ? cards[0]!.id : null);
  const [busy, setBusy] = useState(false);
  const send = async (reason: ReportReason) => {
    if (chosen === null) return;
    setBusy(true);
    try {
      const { table } = await api.report(chosen, reason, pack);
      toast('Thanks. That picture is out of play until someone checks it.');
      onDone(table);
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
          <button key={reason.id} type="button" disabled={chosen === null || busy} onClick={() => send(reason.id)}>
            <strong>{reason.label}</strong>
            <span>{reason.more}</span>
          </button>
        ))}
      </div>
      <p className="fine">The picture leaves the game right away. It stays on Wikimedia Commons, which has its own rules.</p>
    </Dialog>
  );
}
