import { REACTIONS, TIER, TIERS } from '../../shared/rules.ts';
import type { BinderCard } from '../../shared/types.ts';
import { Suit, TierMark } from '../art/Marks.tsx';
import { MiniCard } from './Card.tsx';

const ROWS = TIERS.filter((tier) => tier.id > TIER.common).toReversed();
export const CHECKLIST_SIZE = ROWS.length * REACTIONS.length;

/** The card in your binder that fills a square, going by the suit the crowd gave it. */
const fills = (cards: BinderCard[], tier: number, suit: string) =>
  cards.find(({ card, reaction }) => card.tier === tier && (card.suit ?? reaction) === suit)?.card;

export const checked = (cards: BinderCard[]): number =>
  ROWS.reduce((sum, tier) => sum + REACTIONS.filter((suit) => fills(cards, tier.id, suit.id)).length, 0);

/** One of every suit in every finish. Nobody has to finish it, but an empty square is hard to ignore. */
export function Checklist({ cards }: { cards: BinderCard[] }) {
  return (
    <table className="checklist">
      <thead>
        <tr>
          <th scope="col"><span className="sr-only">Tier</span></th>
          {REACTIONS.map((suit) => (
            <th key={suit.id} scope="col" data-suit={suit.id}><span className="card-suit"><Suit id={suit.id} size={20} /></span><span className="suit-word">{suit.name}</span></th>
          ))}
        </tr>
      </thead>
      <tbody>
        {ROWS.map((tier) => (
          <tr key={tier.id}>
            <th scope="row"><TierMark tier={tier.id} size={11} /><span>{tier.name}</span></th>
            {REACTIONS.map((suit) => {
              const card = fills(cards, tier.id, suit.id);
              return <td key={suit.id} data-suit={suit.id}>{card ? <MiniCard card={card} want={250} /> : <span className="pocket"><Suit id={suit.id} size={20} /></span>}</td>;
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
