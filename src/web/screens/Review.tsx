import { type FormEvent, useState } from 'react';
import { imageUrl } from '../../shared/rules.ts';
import { type ReviewItem, api } from '../api.ts';
import { ago } from '../format.ts';
import { useTitle } from '../hooks.ts';
import { messageOf } from '../store.ts';

const LABELS: Record<string, string> = { sensitive: 'upsetting', person: 'privacy', scan: 'a document', broken: 'didn’t load' };

/** For whoever runs the site: look at reported pictures and decide. */
export function Review() {
  useTitle('Review');
  const [token, setToken] = useState('');
  const [items, setItems] = useState<ReviewItem[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const attempt = (work: Promise<ReviewItem[]>) => work.then((next) => { setItems(next); setProblem(null); }, (error: unknown) => setProblem(messageOf(error)));
  const open = (event: FormEvent) => {
    event.preventDefault();
    void attempt(api.reviewQueue(token));
  };
  return (
    <main className="page review">
      <h1>Reported pictures</h1>
      {problem && <p role="alert">{problem}</p>}
      {!items ? (
        <form onSubmit={open}>
          <label>Admin token <input type="password" value={token} onChange={(event) => setToken(event.target.value)} autoComplete="current-password" /></label>
          <button type="submit" className="button">Open the queue</button>
        </form>
      ) : items.length === 0 ? <p className="empty">Nothing waiting.</p> : (
        <ul>
          {items.map(({ card, reasons, at }) => (
            <li key={card.id}>
              <img src={imageUrl(card, 500)} alt={card.name} loading="lazy" />
              <div>
                <h2>{card.name}</h2>
                <p>Reported as {reasons.map((reason) => LABELS[reason] ?? reason).join(', ')}, {ago(at)}. <a href={card.page} target="_blank" rel="noreferrer">See it on Commons</a></p>
                <div className="buttons">
                  <button type="button" className="button" onClick={() => attempt(api.review(token, card.id, 'restore'))}>Put it back</button>
                  <button type="button" className="button button-danger" onClick={() => attempt(api.review(token, card.id, 'remove'))}>Keep it out</button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
