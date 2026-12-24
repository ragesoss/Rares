import { useState } from 'react';
import { imageUrl } from '../../shared/rules.ts';
import type { News } from '../../shared/types.ts';
import { api } from '../api.ts';
import { Icons } from '../art/Marks.tsx';
import { Link } from '../components/Bits.tsx';
import { Dialog } from '../components/Dialog.tsx';
import { Disc, lettersFor } from '../components/Faces.tsx';
import { count, plural } from '../format.ts';

const isRight = (item: News) => item.guess.id === item.kept.id;
const nameOf = (item: News) => (item.who.id === 'crowd' ? 'Most people' : item.who.id === 'host' ? 'The host' : item.who.name);
const kindOf = (item: News) => (item.who.id === 'crowd' || item.who.id === 'host' ? item.who.id : 'friend');

/** Answers to older guesses: a friend who played late, or a day that ended. */
export function NewsButton({ news, onSeen }: { news: News[]; onSeen: () => void }) {
  const [open, setOpen] = useState(false);
  const letters = lettersFor(news.map((item) => item.who));
  const close = () => {
    setOpen(false);
    void api.told(news.map((item) => [item.round, item.who.id])).catch(() => {});
    onSeen();
  };
  const [first] = news as [News];
  return (
    <>
      <button type="button" className="news" onClick={() => setOpen(true)}>
        {news.length > 1 ? `${plural(news.length, 'answer')} came in` : `${nameOf(first)} kept ${first.who.id === 'crowd' ? 'theirs' : 'one'}. ${isRight(first) ? 'You were right!' : 'See which'}`}
      </button>
      {open && (
        <Dialog title="Since you were last here" onClose={close}>
          <ul className="news-list">
            {news.map((item) => (
              <li key={`${item.round} ${item.who.id}`}>
                <Disc who={{ ...item.who, kind: kindOf(item) }} letters={letters.get(item.who.id)} size={44} />
                <p>
                  <strong>{nameOf(item)} kept this one{isRight(item) ? ', and you knew' : ''}</strong>
                  <Link to={item.number === null ? `/guess/${item.round}` : `/day/${item.round}`} onClick={close}>{item.number === null ? 'See the five' : `No. ${count(item.number)}`}</Link>
                </p>
                <span className="slip slip-big" data-mark={isRight(item) ? 'right' : undefined}>
                  <img src={imageUrl(item.kept, 250)} alt="What they kept" />
                  {isRight(item) && <i aria-hidden="true"><Icons.Right size={13} /></i>}
                </span>
                {!isRight(item) && (
                  <span className="slip slip-was"><img src={imageUrl(item.guess, 250)} alt="What you said" /><i aria-hidden="true"><Icons.Close size={11} /></i></span>
                )}
              </li>
            ))}
          </ul>
        </Dialog>
      )}
    </>
  );
}
