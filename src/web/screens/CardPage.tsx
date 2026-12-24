import { useState } from 'react';
import { REACTIONS, TIER, TIERS, tierName } from '../../shared/rules.ts';
import type { CardStory } from '../../shared/types.ts';
import { api } from '../api.ts';
import { Icons, Suit, TierBadge } from '../art/Marks.tsx';
import { Player, Problem, Waiting } from '../components/Bits.tsx';
import { Flipper, Tilt } from '../components/Card.tsx';
import { Report } from '../components/Report.tsx';
import { copyText, dateOf, longDay, plural } from '../format.ts';
import { useLoad, useTitle } from '../hooks.ts';
import { navigate } from '../router.ts';
import { toast } from '../store.ts';
import { Facts } from './Reveal.tsx';

export function CardPage({ id }: { id: number }) {
  const { data, problem, retry } = useLoad(() => api.card(id), [id]);
  useTitle(data?.card.name ?? 'Card');
  if (problem) return <main className="page"><Problem message={problem} onRetry={retry} /></main>;
  if (!data) return <main className="page"><Waiting /></main>;
  return <Story story={data} />;
}

function Story({ story }: { story: CardStory }) {
  const { card } = story;
  const [flipped, setFlipped] = useState(false);
  const [reporting, setReporting] = useState(false);
  const file = card.title.replace(/^File:/, '');
  const votes = Object.values(story.reactions).reduce((sum, value) => sum + value, 0);
  const gem = card.badge === null && card.used === 0;
  const copy = async () => {
    const text = `[[File:${file}|thumb|${card.name.replaceAll(/[[\]|]/g, '')}]]`;
    toast((await copyText(text)) ? 'Copied. Paste it into any wiki article.' : 'Your browser wouldn’t let us copy that.');
  };
  return (
    <main className="card-page">
      <div className="card-page-card">
        <Tilt className="fit">
          <Flipper card={card} want={1_280} story={story} flipped={flipped} onFlip={() => setFlipped(!flipped)} />
        </Tilt>
        <button type="button" className="quiet" onClick={() => setFlipped(!flipped)}><Icons.Flip size={17} /> Turn it over</button>
      </div>
      <div className="card-page-text">
        <div className="card-page-marks">
          {/* A Featured Picture was never on the ladder, so "Common" would be a strange thing to call it. */}
          {(card.tier > 0 || card.badge !== 'featured') && <TierBadge tier={card.tier} big />}
          {card.suit && <span className="suit-tag" data-suit={card.suit}><Suit id={card.suit} size={16} /> {REACTIONS.find((reaction) => reaction.id === card.suit)!.name}</span>}
          {card.badge && <span className="seal">{card.badge[0]!.toUpperCase() + card.badge.slice(1)} Picture on Commons</span>}
        </div>
        <Facts card={card} own />

        <section>
          <h2>How it got here</h2>
          {card.tier === 0 && card.badge === 'featured' && <p>We hid it in a pack as a ringer, to see who’d notice. Ringers don’t climb.</p>}
          <ol className="ladder">
            {story.climbs.map((step, index) => (
              <li key={index} data-tier={step.tier}>
                <strong>{tierName(step.tier)}</strong>
                <span>
                  {step.tier === TIER.mythic
                    ? <>was everyone’s favorite on {longDay(step.day!)}</>
                    : <>{step.by ? <Player player={step.by} /> : 'someone'} {index === 0 ? 'found it' : 'kept it too'}, {dateOf(step.at)}</>}
                </span>
              </li>
            ))}
            {card.tier < TIER.legendary && card.tier > 0 && (
              <li className="ladder-next"><strong>{tierName(card.tier + 1)}</strong><span>one more stranger, one in {TIERS[card.tier + 1]!.odds}</span></li>
            )}
          </ol>
          <p>
            It has won {story.wins} of {plural(story.wins + story.losses, 'duel')}
            {card.upsets > 0 && `, and beaten a hidden Featured Picture ${card.upsets === 1 ? 'once' : `${card.upsets} times`}`}.
          </p>
          {votes > 0 && (
            <ul className="votes">
              {REACTIONS.filter((reaction) => story.reactions[reaction.id]).map((reaction) => (
                <li key={reaction.id} data-suit={reaction.id}><Suit id={reaction.id} size={15} /> {reaction.name} {story.reactions[reaction.id]}</li>
              ))}
            </ul>
          )}
        </section>

        <section>
          <h2>{gem ? 'Give it a home' : 'Put it to use'}</h2>
          <p>
            {gem
              ? 'No article uses this picture. If you know one that should, it’s free to add.'
              : story.usedOn.length > 0
                ? <>Already used in {story.usedOn.map((use, index) => <span key={use.url}>{index > 0 && ', '}<a href={use.url} target="_blank" rel="noreferrer">{use.title}</a> ({use.wiki.replace(/\.org$/, '')})</span>)}{card.used > story.usedOn.length && ` and ${card.used - story.usedOn.length} more`}.</>
                : 'It’s free to use in any article, or anywhere else.'}
          </p>
          <div className="buttons">
            <button type="button" className="button" onClick={copy}><Icons.Copy size={17} /> Copy wikitext</button>
            {card.tier >= TIER.rare && card.badge !== 'featured' && (
              <a className="button" href="https://commons.wikimedia.org/wiki/Commons:Featured_picture_candidates" target="_blank" rel="noreferrer">Nominate it <Icons.Out size={16} /></a>
            )}
          </div>
        </section>

        {story.categories.length > 0 && (
          <section>
            <h2>More like this on Commons</h2>
            <ul className="categories">
              {story.categories.slice(0, 8).map((category) => (
                <li key={category}><a href={`https://commons.wikimedia.org/wiki/Category:${encodeURIComponent(category.replaceAll(' ', '_'))}`} target="_blank" rel="noreferrer">{category}</a></li>
              ))}
            </ul>
          </section>
        )}
        <button type="button" className="quiet" onClick={() => setReporting(true)}>Report this picture</button>
      </div>
      {reporting && <Report cards={[card]} onClose={() => setReporting(false)} onDone={(pulled) => { setReporting(false); if (pulled) navigate('/gallery'); }} />}
    </main>
  );
}
