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

/** A player the way everybody sees them: by the made-up name, with the address of their public page. */
export interface PlayerRef {
  id: string;
  name: string;
}

export interface Me {
  /** What friends' browsers know them by. Their public page has an address of its own, so that nobody gets from one to the other. */
  id: string;
  page: string;
  name: string;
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
  /** Have they kept one of Today's five? */
  playedToday: boolean;
  /** What friends call them. Only people in their groups, or with a link they made, ever see it. */
  nickname: string | null;
  colour: number;
  groups: number;
}

/** A player the way friends see them. The id isn't the one of their public page. */
export interface Face {
  id: string;
  name: string;
  colour: number;
}

export interface Config {
  demo: boolean;
  wikimediaLogin: boolean;
  /** Where links to the game point. Null when this copy has no address anyone else could open. */
  shareUrl: string | null;
  /** Where to write to whoever runs this copy, for instance to ask for a day to host. */
  contact: string | null;
}

export interface Hello {
  /** When it was put together, so one that arrives late can't undo a newer one. */
  at: number;
  me: Me;
  config: Config;
}

export interface Table extends Hello {
  packs: SealedPack[];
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
  /** The pack to pass on, if there is something to compare. */
  share: string | null;
  table: Table;
}

/** Who put a day's five together. Guests come with a name, the house without one. */
export interface Host {
  /** On a day nobody hosts, the one to guess is the picture most people keep. */
  kind: 'guest' | 'house' | 'crowd';
  name: string;
  about: string;
  /** One line to go on. */
  hint: string;
  url: string | null;
}

/** A picture in a round, with a plain description for people who can't see it. */
export interface RoundCard extends BlindCard {
  alt: string;
}

/** Somebody to guess, and how that went. The host of a day is "host", or "crowd" when there isn't one. */
export interface Mind extends Face {
  kind: 'host' | 'crowd' | 'friend';
  /** Have they kept one yet? */
  chosen: boolean;
  /** The card you said, or that you had no idea. Null until you've been asked. */
  guess: number | 'pass' | null;
  /** The card they did keep. Nobody is told before they have had their own guess. */
  kept: number | null;
  /** How often you've been right about them before. */
  right: number;
  of: number;
  /** What they've kept lately, newest first. */
  lately: { card: BlindCard; kind: Reaction | null }[];
  /** What they thought you would keep. */
  ofYou: number | null;
  /** News: you guessed, and only found out the answer now. */
  news: boolean;
}

/** Five pictures. Keep one, then guess what others kept. Either a day's five or a pack somebody passed on. */
export interface Round {
  /** The day, or the pack's id. */
  id: string;
  day: string | null;
  /** Days are numbered from the first one, because dates differ around the world. */
  number: number | null;
  /** When a day ends. Null for one that has, and for packs. */
  closesAt: number | null;
  host: Host | null;
  /** Whoever sent the link that led here. */
  from: Face | null;
  cards: RoundCard[];
  /** Friends who have already kept one. Not which. */
  ready: Face[];
  /** The card you kept. */
  mine: number | null;
  /** Empty until you've kept one. */
  minds: Mind[];
  /** After your guesses, everything there is to know. */
  answers: Answers | null;
  /** What came of older guesses since you last looked. */
  news: News[];
  /** The day you last played, if anybody guessed yours: how many did, and how many were right. Gone once you've kept one today. */
  lastTime: { day: string; of: number; right: number } | null;
}

export interface Answers {
  closed: boolean;
  plays: number;
  /** The favourite, once the day is over. */
  winner: number | null;
  cards: {
    card: Card;
    /** Each picture was picked to be one of the five kinds. */
    kind: Reaction | null;
    story: string;
    /** Where to read more about it, and to check the story. */
    source: string | null;
    keeps: number;
    share: number;
  }[];
  /** Of everybody who guessed the host, or everyone's favourite: how many were right. Null while there is no telling. */
  leader: { of: number; right: number } | null;
  /** What people thought you would keep, all of them together. */
  readers: { of: number; right: number; said: { card: number; times: number }[] };
  /** People from the player's groups who opened a pack that was passed on. Anybody else only shows in the totals. */
  others: (Face & { kept: number })[];
  /** The end of the link that lets anyone guess yours. */
  link: string;
}

export interface News {
  round: string;
  number: number | null;
  who: Face;
  guess: BlindCard;
  kept: BlindCard;
}

/** How a member of a group is doing at reading the others. */
export interface Reader {
  id: string;
  right: number;
  of: number;
}

export interface GroupSummary {
  code: string;
  name: string;
  /** Who's in it, whether they have kept one of Today's five, and whether they haven't been seen for days. */
  people: (Face & { chosen: boolean; away: boolean })[];
}

/** What a link to a group shows somebody who isn't in it. */
export interface GroupInvite extends GroupSummary {
  member: false;
  full: boolean;
}

export interface Group extends GroupSummary {
  member: true;
  /** Whoever made it can take people out and change the link. */
  maker: boolean;
  /** Today's number. */
  number: number | null;
  week: Reader[];
  ever: Reader[];
  /** How often others have been right about each of them. */
  readBy: Reader[];
  /** How often two of them keep the same picture. */
  pairs: { a: string; b: string; same: number; of: number }[];
  /** The kind each of them keeps most. */
  habits: { id: string; kind: Reaction; times: number; of: number }[];
  /** Days that are over. Who kept what stays out of it until the player has had their own go at that day. */
  days: { day: string; number: number; cards: BlindCard[]; played: boolean; picks: { id: string; kept: number }[] }[];
}

/** A day that is over, for looking back or for playing it after all. */
export interface PastDay {
  day: string;
  number: number;
  host: Host;
  cards: BlindCard[];
  mine: number | null;
}

export interface CrownedDay {
  day: string;
  card: Card;
  share: number;
  plays: number;
}

/** One of the five on a host's desk. */
export interface HostPick {
  card: Card;
  kind: Reaction;
  story: string;
  alt: string;
}

/** What a host gets to work with, behind their private link. */
export interface HostDesk {
  day: string;
  /** Too late to change anything once it has been played, or once its day went by unfinished. */
  state: 'open' | 'today' | 'over' | 'missed';
  name: string;
  about: string;
  hint: string;
  url: string;
  picks: HostPick[];
  kept: number | null;
  /** Everything a day needs is there. */
  ready: boolean;
  /** How it went, or is going: how many played, and how many of those who guessed got it right. */
  result: { plays: number; guessed: number; right: number } | null;
}

/** A day on the operator's calendar. */
export interface Booking {
  day: string;
  guest: { name: string; token: string; pictures: number; stories: number; ready: boolean } | null;
  /** Who gets the day as things stand. */
  plan: 'guest' | 'house' | 'crowd';
}

/** What the person running the game wants to know. Simulated players don't count. */
export interface Numbers {
  number: number;
  /** For each of the last fourteen days: how many kept one, and how many of them had been there the day before. */
  days: { day: string; plays: number; guesses: number; back: number }[];
  /** Of the people who first played a week ago or longer, how many have played in the last seven days. */
  regulars: { of: number; still: number };
  groups: {
    /** Groups by age, without their names, which are nobody else's business. */
    list: { id: number; made: string; people: number; grewFrom: number | null; days: number[] }[];
    /** Of the groups that are two weeks old: how many still play together in their second week. */
    secondWeek: { of: number; still: number };
    /** Groups made by somebody who first came to play in another group. */
    grown: number;
  };
  house: number;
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
  /** Who opened your pack, if you share a group with them, and the pack. */
  by: Face | null;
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
