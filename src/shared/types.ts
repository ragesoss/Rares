/** What travels between the server and the browser. */
import type { Reaction } from './rules.ts';
import type { ThemeId } from './themes.ts';

/** All a player may know about a card before choosing. */
export interface BlindCard {
  id: number;
  thumb: string | null;
  original: string;
  width: number;
  height: number;
}

export interface SealedPack {
  id: string;
  theme: ThemeId;
  cards: BlindCard[];
}

export type Badge = 'featured' | 'quality' | 'valued';

/** The full story, shown once the choice is made. */
export interface Card extends BlindCard {
  title: string;
  name: string;
  description: string;
  author: string;
  license: string;
  licenseUrl: string | null;
  made: string;
  page: string;
  theme: ThemeId;
  tier: number;
  suit: Reaction | null;
  /** Commons' own recognition, if any. */
  badge: Badge | null;
  /** Number of wiki pages using the file when it was collected. */
  used: number;
  /** Times it beat a Featured Picture that the player did not know was one. */
  upsets: number;
  finder: PlayerRef | null;
  uploadedAt: string;
}

export interface PlayerRef {
  id: string;
  name: string;
}

export interface Me extends PlayerRef {
  /** The account they sign in with. Nobody else is told, unless they choose to go by it. */
  wikimedia: string | null;
  ownName: boolean;
  points: number;
  packs: number;
  kept: number;
  streak: number;
  /** Things that happened since they last looked, and how many of those were friends opening packs. */
  unseen: number;
  friends: number;
  dailyPlayed: boolean;
}

export interface Config {
  demo: boolean;
  wikimediaLogin: boolean;
  /** Where links to the game point. Null when this copy has no address anyone else could open. */
  shareUrl: string | null;
}

export interface Table {
  /** When it was put together, so one that arrives late can't undo a newer one. */
  at: number;
  me: Me;
  packs: SealedPack[];
  config: Config;
}

export type Outcome =
  /** A fresh card, kept for the first time. */
  | 'found'
  /** A card other people had already kept climbed another tier. */
  | 'raised'
  /** The kept card was a hidden Featured Picture. */
  | 'spotted'
  /** Kept from a friend's pack, which doesn't move it: friends aren't strangers. */
  | 'kept'
  | 'tossed'
  /** Finished too quickly to count. */
  | 'rushed';

export interface Reveal {
  outcome: Outcome;
  kept: Card;
  from: number;
  to: number;
  reaction: Reaction | null;
  others: Card[];
  /** The hidden Featured Picture in this pack, if there was one. */
  control: { id: number; kept: boolean } | null;
  points: number;
  /** Set if a friend opened this pack first: who, and which card they kept. */
  friend: { from: PlayerRef; kept: number } | null;
  /** The pack to pass on, if there is something to compare. */
  share: string | null;
  table: Table;
}

/** A pack somebody passed on: the same five pictures, opened by more than one person. */
export interface FriendPack {
  id: string;
  theme: ThemeId;
  from: PlayerRef;
  /** Present until the player has chosen. */
  pack: SealedPack | null;
  result: { mine: number; cards: { card: Card; keepers: PlayerRef[] }[] } | null;
}

export interface DailyState {
  day: string;
  closesAt: number;
  /** Present until the player has chosen. */
  pack: SealedPack | null;
  result: DailyResult | null;
  yesterday: CrownedDay | null;
}

export interface DailyResult {
  day: string;
  closed: boolean;
  plays: number;
  cards: { card: Card; keeps: number; share: number }[];
  winner: number | null;
  mine: {
    kept: number;
    reaction: Reaction | null;
    /** For each of the player's four duels, the share of other players who agreed. */
    duels: { winner: number; loser: number; agree: number | null }[];
  } | null;
  streak: number;
}

export interface CrownedDay {
  day: string;
  card: Card;
  share: number;
  plays: number;
}

export interface BinderCard {
  card: Card;
  reaction: Reaction | null;
  keptAt: number;
  slot: number | null;
  found: boolean;
}

export interface Profile {
  player: PlayerRef;
  joined: number;
  points: number;
  packs: number;
  kept: number;
  found: number;
  streak: number;
  eye: number | null;
  judged: number;
  tiers: number[];
  top: Card[];
  best: Card[];
}

export interface FeedEvent {
  id: number;
  kind: 'climb' | 'crown' | 'daily' | 'friend';
  card: Card;
  tier: number;
  points: number;
  at: number;
  /** The friend who opened your pack, and the pack. */
  by: PlayerRef | null;
  pack: string | null;
}

export interface GalleryPage {
  cards: Card[];
  total: number;
  next: number | null;
}

export interface CardStory {
  card: Card;
  wins: number;
  losses: number;
  reactions: Partial<Record<Reaction, number>>;
  climbs: { tier: number; by: PlayerRef | null; at: number; day: string | null }[];
  categories: string[];
  usedOn: { wiki: string; title: string; url: string }[];
  mine: boolean;
}

export interface Leader {
  player: PlayerRef;
  points: number;
  best: Card | null;
}

export interface Stats {
  packs: number;
  duels: number;
  players: number;
  looked: number;
  tiers: number[];
  gems: number;
}
