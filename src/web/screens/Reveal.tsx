import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { type Reaction, TIER, tierName } from '../../shared/rules.ts';
import { themeName } from '../../shared/themes.ts';
import type { Card, Reveal as Result, SealedPack } from '../../shared/types.ts';
import { imageUrl } from '../../shared/rules.ts';
import { Icons, Suit, TierBadge } from '../art/Marks.tsx';
import { Wrapper } from '../art/Wrapper.tsx';
import { Link, Player, RankMeter } from '../components/Bits.tsx';
import { Burst } from '../components/Burst.tsx';
import { Flipper, Picture, Tilt, playWidth } from '../components/Card.tsx';
import { Room } from '../components/Room.tsx';
import { an, monthOf, plural } from '../format.ts';
import { passOn } from '../share.ts';
import { sound } from '../sound.ts';
import type { Finish } from './Session.tsx';

/** The color of the last tap floods the room, the card turns over, and you learn what you picked. */
export function Reveal({ finish, result, stuck, onRetry, onOpen, onClose }: {
  finish: Finish;
  /** Null while the server is still thinking. */
  result: Result | null;
  stuck?: string;
  onRetry: () => void;
  onOpen: (pack: SealedPack) => void;
  onClose: () => void;
}) {
  const calm = useReducedMotion();
  const [flipped, setFlipped] = useState(false);
  const tossed = finish.reaction === null;

  const shownAt = useRef(0);
  useEffect(() => {
    if (!result) return;
    shownAt.current = performance.now();
    if (result.outcome === 'spotted') sound.spotted();
    else if (result.to > result.from) sound.climb(result.to);
  }, [result]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === 'Escape') return onClose();
      // The same keys just named the suit. A second press by accident shouldn't skip what comes of it.
      const pack = performance.now() - shownAt.current > 900 ? result?.table.packs[Number(event.key) - 1] : undefined;
      if (pack) onOpen(pack);
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [result, onOpen, onClose]);

  return (
    <Room className="reveal" label="What you kept" data-suit={finish.reaction ?? undefined} data-tossed={tossed || undefined}>
      <motion.div
        className="flood"
        style={{ '--x': `${finish.from.x}px`, '--y': `${finish.from.y}px` } as CSSProperties}
        initial={calm ? { opacity: 0 } : { clipPath: `circle(0px at ${finish.from.x}px ${finish.from.y}px)` }}
        animate={calm ? { opacity: 1 } : { clipPath: `circle(160vmax at ${finish.from.x}px ${finish.from.y}px)` }}
        transition={{ duration: calm ? 0.2 : 0.55, ease: [0.3, 0, 0.3, 1] }}
      />
      <div className="session-bar">
        <button type="button" className="icon-button" onClick={onClose} aria-label="Back to the table"><Icons.Close /></button>
        {result && <RankMeter points={result.table.me.points} />}
      </div>
      <div className="stage">
        <div className="stage-card">
          <AnimatePresence mode="wait" initial={false}>
            {!result || tossed ? (
              <motion.div
                key="blank"
                className="contender"
                initial={false}
                animate={tossed ? { y: '12vh', rotate: -9, scale: 0.72, opacity: 0.55 } : { scale: [1, 0.965, 1] }}
                exit={calm ? { opacity: 0 } : { rotateY: 90, transition: { duration: 0.16, ease: 'easeIn' } }}
                transition={{ duration: 0.3 }}
              >
                <div className="print" style={{ '--r': (finish.kept.width / finish.kept.height).toFixed(4) } as CSSProperties}>
                  <Picture card={finish.kept} want={playWidth()} alt="" />
                  {finish.reaction && <Stamp reaction={finish.reaction} />}
                </div>
              </motion.div>
            ) : (
              <motion.div
                key="front"
                className="contender"
                initial={calm ? { opacity: 0 } : { rotateY: -90, scale: 1.05 }}
                animate={{ rotateY: 0, scale: 1, opacity: 1 }}
                transition={{ type: 'spring', stiffness: 210, damping: 17 }}
              >
                <Tilt className="fit">
                  <Flipper card={result.kept} want={playWidth()} tier={result.to} flipped={flipped} onFlip={() => setFlipped(!flipped)} />
                </Tilt>
              </motion.div>
            )}
          </AnimatePresence>
          {result && result.to > result.from && <Burst tier={result.to} />}
        </div>

        {!result && (stuck ? (
          <div className="stage-panel story" role="alert">
            <h1>That didn’t go through</h1>
            <p>{stuck} Your picks are safe here.</p>
            <button type="button" className="button button-big" onClick={onRetry} autoFocus>Try again</button>
          </div>
        ) : <p className="stage-panel sending" role="status">Still sending…</p>)}
        {result && (
          <motion.div
            className="stage-panel story"
            initial={calm ? { opacity: 0 } : { opacity: 0, y: 26 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, delay: calm || tossed ? 0 : 0.18 }}
          >
            {result.friend && result.outcome !== 'rushed' ? <FriendHeadline result={result} friend={result.friend} /> : <Headline result={result} />}
            {!tossed && <Facts card={result.kept} />}
            {result.share && result.table.config.shareUrl && <AskFriend pack={result.share} shareUrl={result.table.config.shareUrl} again={result.friend !== null} />}
            <Others result={result} />
          </motion.div>
        )}
      </div>

      {result && (
        <nav className="tray" aria-label="Open another pack">
          <span>Open another</span>
          <div>
            {result.table.packs.map((pack, index) => (
              <motion.button
                key={pack.id}
                type="button"
                onClick={() => onOpen(pack)}
                aria-label={`Open the ${themeName(pack.theme)} pack`}
                initial={calm ? false : { y: 120 }}
                animate={{ y: 0 }}
                transition={{ type: 'spring', stiffness: 300, damping: 26, delay: 0.35 + index * 0.06 }}
              >
                <Wrapper theme={pack.theme} />
              </motion.button>
            ))}
          </div>
        </nav>
      )}
    </Room>
  );
}

function Stamp({ reaction }: { reaction: Reaction }) {
  return (
    <motion.span
      className="stamp" data-suit={reaction}
      initial={{ scale: 2.6, rotate: 18, opacity: 0 }}
      animate={{ scale: 1, rotate: -10, opacity: 1 }}
      transition={{ type: 'spring', stiffness: 620, damping: 26 }}
    >
      <Suit id={reaction} size={54} />
    </motion.span>
  );
}

const PEOPLE = ['', 'One person has', 'Two people have', 'Three people have', 'Four people have'];

function Headline({ result }: { result: Result }) {
  const { outcome, kept, to, control } = result;
  const upset = control && !control.kept && outcome !== 'tossed' && outcome !== 'rushed';
  return (
    <div className="headline" role="status">
      {(outcome === 'found' || outcome === 'raised') && <TierBadge tier={to} big />}
      {outcome === 'found' && (
        <>
          <h1>You found {an(tierName(to))}</h1>
          <p>It had been sitting on Commons since {monthOf(kept.uploadedAt)}. You kept it first, so it carries your name, and if a stranger keeps it too, it turns Rare.</p>
        </>
      )}
      {outcome === 'raised' && (
        <>
          <h1>{to === TIER.legendary ? 'You just made a Legendary' : `Your pick made it ${tierName(to)}`}</h1>
          <p>
            {kept.finder && <><Player player={kept.finder} /> found it. </>}
            {PEOPLE[to]} now picked it out of five, none of them knowing what it was.
            {to === TIER.legendary && ' That’s one in 625, and it’s headed for a Daily Five.'}
          </p>
        </>
      )}
      {outcome === 'spotted' && (
        <>
          <span className="seal">Featured Picture</span>
          <h1>You spotted the ringer</h1>
          <p>We hid a Featured Picture in this pack. Volunteers on Commons have voted about one file in 7,000 that good, and you picked it blind.</p>
        </>
      )}
      {outcome === 'tossed' && (
        <>
          <h1>Back in the box</h1>
          <p>Fair enough. Knowing what isn’t worth keeping is useful too.{control && ' One of them was a Featured Picture, for what it’s worth.'}</p>
        </>
      )}
      {outcome === 'rushed' && (
        <>
          <h1>Too quick to count</h1>
          <p>Give the pictures a proper look and your pick will move them.</p>
        </>
      )}
      {upset && <p className="upset"><strong>Upset!</strong> It beat a Featured Picture that was hidden in the same pack.</p>}
    </div>
  );
}

function FriendHeadline({ result, friend }: { result: Result; friend: NonNullable<Result['friend']> }) {
  const { kept, outcome, others } = result;
  const theirs = others.find((card) => card.id === friend.kept);
  return (
    <div className="headline" role="status">
      <TierBadge tier={result.to} big />
      <h1>You and {friend.from.name} {theirs ? 'disagree' : 'agree'}</h1>
      <p>
        {theirs ? <>They kept “{theirs.name}” out of the same five.</> : 'Out of the same five pictures, you both kept this one.'}
        {outcome === 'found' && ' Yours had been passed over, so you rescued it, and now it carries your name.'}
        {outcome === 'spotted' && ` And ${theirs ? 'yours' : 'it'} is a Featured Picture we hid in the pack.`}
        {outcome === 'kept' && kept.finder?.id === friend.from.id && theirs === undefined && ' You both score if it climbs.'}
      </p>
      {result.share && <Link to={`/pack/${result.share}`}>See who kept what</Link>}
    </div>
  );
}

/** Friends open the same five, blind. It's the best argument starter we have. */
function AskFriend({ pack, shareUrl, again }: { pack: string; shareUrl: string; again: boolean }) {
  return (
    <section className="ask">
      <button type="button" className="button" onClick={() => passOn(pack, shareUrl)}><Icons.Send size={18} /> {again ? 'Ask someone else' : 'Ask a friend'}</button>
      <p>Send them the same five pictures and see which one they keep.</p>
    </section>
  );
}

export function Facts({ card, own = false }: { card: Card; own?: boolean }) {
  return (
    <section className="facts">
      <h2>{card.name}</h2>
      <p className="byline">{[card.author, card.made].filter(Boolean).join(', ')}</p>
      {card.description && card.description !== card.name && <p>{card.description}</p>}
      <p className="usage">
        {card.badge === null && card.used === 0
          ? 'A hidden gem: no award on Commons, and no article uses it.'
          : card.used > 0
            ? `Used in ${plural(card.used, 'wiki article')}.`
            : 'Not used in any wiki article.'}
      </p>
      <p className="links">
        {card.tier > 0 && !own && <Link to={`/card/${card.id}`}>Card page</Link>}
        <a href={card.page} target="_blank" rel="noreferrer">See it on Commons</a>
        {card.licenseUrl ? <a href={card.licenseUrl} target="_blank" rel="noreferrer">{card.license}</a> : <span>{card.license}</span>}
      </p>
    </section>
  );
}

function Others({ result }: { result: Result }) {
  return (
    <section className="others">
      <h2>{result.outcome === 'tossed' ? 'What they were' : 'What you passed over'}</h2>
      <ul>
        {(result.outcome === 'tossed' ? [result.kept, ...result.others] : result.others).map((card) => (
          <li key={card.id}>
            <a href={card.page} target="_blank" rel="noreferrer">
              <img src={imageUrl(card, 330)} alt="" loading="lazy" />
              <span>{card.name}</span>
              {card.id === result.control?.id && <em>Featured Picture</em>}
              {card.id === result.friend?.kept && <em>{result.friend.from.name} kept it</em>}
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
