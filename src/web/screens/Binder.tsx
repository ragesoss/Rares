import { useMemo, useState } from 'react';
import { type Reaction, TIERS } from '../../shared/rules.ts';
import type { BinderCard, Config, Me } from '../../shared/types.ts';
import { api } from '../api.ts';
import { Chips, Link, Problem, RankMeter, SuitChips, Waiting } from '../components/Bits.tsx';
import { MiniCard } from '../components/Card.tsx';
import { CHECKLIST_SIZE, Checklist, checked } from '../components/Checklist.tsx';
import { Dialog } from '../components/Dialog.tsx';
import { copyText, plural } from '../format.ts';
import { useLoad, useTitle } from '../hooks.ts';
import { complain, loadHello, setMe, startOver, toast } from '../store.ts';

const SLOTS = 5;

export function Binder({ me, config }: { me: Me; config: Config }) {
  useTitle('Your binder');
  const { data, setData, problem, retry } = useLoad(() => api.binder(), [me.id]);
  const [view, setView] = useState<'cards' | 'finds' | 'checklist'>('cards');
  const [suit, setSuit] = useState<Reaction | null>(null);
  const [sort, setSort] = useState<'new' | 'rare'>('new');
  const [picking, setPicking] = useState(false);

  const top = useMemo(() => (data ?? []).filter((entry) => entry.slot !== null).toSorted((a, b) => a.slot! - b.slot!), [data]);
  const shown = useMemo(() => {
    const list = (data ?? []).filter((entry) => (suit === null || entry.reaction === suit) && (view !== 'finds' || entry.found));
    return sort === 'rare' ? list.toSorted((a, b) => b.card.tier - a.card.tier || b.keptAt - a.keptAt) : list;
  }, [data, suit, sort, view]);

  const toggle = async (entry: BinderCard) => {
    const ids = top.map((other) => other.card.id);
    const next = ids.includes(entry.card.id) ? ids.filter((id) => id !== entry.card.id) : [...ids, entry.card.id];
    if (next.length > SLOTS) return toast('Five is five. Take one out first.');
    const before = data!;
    setData(before.map((other) => ({ ...other, slot: next.includes(other.card.id) ? next.indexOf(other.card.id) + 1 : null })));
    try {
      await api.setTopFive(next);
    } catch (error) {
      setData(before);
      complain(error);
    }
  };

  return (
    <main className="page binder">
      <header className="binder-head">
        <h1>{me.name}</h1>
        <RankMeter points={me.points} />
      </header>
      {problem ? <Problem message={problem} onRetry={retry} /> : !data ? <Waiting /> : data.length === 0 ? (
        <div className="empty">
          <p>Your binder is empty. Every picture you keep goes in here, and climbs when other people keep it too.</p>
          <div className="buttons"><Link to="/" className="button button-big">Today’s five</Link><Link to="/packs" className="button">Open a pack</Link></div>
        </div>
      ) : (
        <>
          <section className="top-five">
            <header>
              <h2>Your top five</h2>
              <button type="button" className="button" aria-pressed={picking} onClick={() => { setPicking(!picking); setView('cards'); }}>{picking ? 'Done' : top.length ? 'Change' : 'Choose'}</button>
            </header>
            {(picking || top.length > 0) && (
              <ol className="pockets five">
                {Array.from({ length: SLOTS }, (_, index) => {
                  const entry = top[index];
                  return <li key={entry?.card.id ?? `empty-${index}`}>{entry ? <MiniCard card={entry.card} onOpen={picking ? () => toggle(entry) : undefined} /> : <span className="pocket" />}</li>;
                })}
              </ol>
            )}
            <p className="fine">
              {picking
                ? 'Tap cards below to put them in or take them out.'
                : <>{top.length > 0 ? 'This is what people see' : 'Pick the cards people see'} on <Link to={`/p/${me.id}`}>your page</Link>.</>}
            </p>
          </section>
          <Chips
            label="Show" value={view} onChange={setView}
            options={[
              { id: 'cards', name: `Cards ${data.length}` },
              { id: 'finds', name: `First finds ${data.filter((entry) => entry.found).length}` },
              { id: 'checklist', name: `Checklist ${checked(data)}/${CHECKLIST_SIZE}` },
            ]}
          />
          {view === 'checklist' ? <Checklist cards={data} /> : (
            <>
              <div className="filters">
                <SuitChips value={suit} onChange={setSuit} />
                <Chips label="Order" value={sort} onChange={setSort} options={[{ id: 'new', name: 'Newest' }, { id: 'rare', name: 'Rarest' }]} />
              </div>
              {shown.length === 0 ? <p className="empty">Nothing like that in here yet.</p> : (
                <ul className="pockets sheet">
                  {shown.map((entry) => (
                    <li key={entry.card.id}>
                      <MiniCard
                        card={{ ...entry.card, suit: entry.reaction ?? entry.card.suit }}
                        onOpen={picking ? () => toggle(entry) : undefined}
                        badge={picking && entry.slot ? <b className="slot-number">{entry.slot}</b> : undefined}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
          <p className="fine">{plural(data.length, 'card')}. {tierLine(data)}</p>
        </>
      )}
      <Account me={me} config={config} />
    </main>
  );
}

function tierLine(cards: BinderCard[]): string {
  return TIERS.toReversed()
    .map((tier) => ({ tier, cards: cards.filter((entry) => entry.card.tier === tier.id).length }))
    .filter((row) => row.cards > 0 && row.tier.id > 0)
    .map((row) => `${row.cards} ${row.tier.name}`)
    .join(', ');
}

function Account({ me, config }: { me: Me; config: Config }) {
  const [link, setLink] = useState<string | null>(null);
  const [naming, setNaming] = useState(false);
  const [forgetting, setForgetting] = useState(false);
  const act = (work: () => Promise<void>) => () => void work().catch(complain);
  return (
    <section className="account">
      <h2>You</h2>
      <p>
        {me.wikimedia
          ? <>Signed in as <strong>{me.wikimedia}</strong> on Wikimedia. Your binder follows you anywhere you sign in.</>
          : config.shareUrl ? 'Your binder lives in this browser. Link another device, or sign in, so you can’t lose it.' : 'Your binder lives in this browser.'}
        {me.wikimedia && !me.ownName && <> Other players know you only as <strong>{me.name}</strong>.</>}
      </p>
      <div className="buttons">
        {!me.wikimedia && config.wikimediaLogin && <a className="button" href="/auth/wikimedia">Sign in with Wikimedia</a>}
        {config.shareUrl && <button type="button" className="button" onClick={act(async () => setLink((await api.link()).url))}>Link another device</button>}
        <button type="button" className="button" onClick={act(async () => setMe(await api.rename()))}>{me.ownName ? 'Give me a made-up name' : 'Give me another name'}</button>
        {me.wikimedia && !me.ownName && <button type="button" className="button" onClick={() => setNaming(true)}>Use my Wikimedia name</button>}
        {me.wikimedia && (
          <button type="button" className="button" onClick={act(async () => { await api.signOut(); await loadHello(); })}>Sign out</button>
        )}
        <button type="button" className="quiet" onClick={() => setForgetting(true)}>Delete everything about me</button>
      </div>
      {link && (
        <Dialog title="Link another device" onClose={() => setLink(null)}>
          <p>Open this link on your other device within 15 minutes. Anything you’ve kept there joins this binder.</p>
          <p className="link-box">{link}</p>
          <button type="button" className="button" onClick={async () => toast((await copyText(link)) ? 'Copied' : 'Select the link and copy it by hand.')}>Copy the link</button>
          <p className="fine">It works once. Anyone who opens it gets your binder, so send it only to yourself.</p>
        </Dialog>
      )}
      {naming && (
        <Dialog title={`Go by ${me.wikimedia}?`} onClose={() => setNaming(false)}>
          <p>Your Wikimedia name takes the place of {me.name} everywhere, including on cards you’ve already found.</p>
          <p>Our open data names nobody, but a card that credits you can be matched to the pack you kept it from. So people who know your name can work out which pictures you passed over for it. You can go back to a made-up name whenever you like.</p>
          <button type="button" className="button" onClick={act(async () => { setMe(await api.goByOwnName()); setNaming(false); })}>Use my Wikimedia name</button>
        </Dialog>
      )}
      {forgetting && (
        <Dialog title="Delete everything about you?" onClose={() => setForgetting(false)}>
          <p>This erases your names, your binder, your points, your sign-in and your place in every group. It can’t be undone.{!config.demo && ' The picks you made stay in the open data, and your name comes off every card they could be matched to.'}</p>
          <button type="button" className="button button-danger" onClick={act(async () => { await api.forget(); await startOver(); })}>Delete it all</button>
        </Dialog>
      )}
    </section>
  );
}
