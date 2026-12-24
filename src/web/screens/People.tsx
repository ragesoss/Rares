import { useState } from 'react';
import { TIERS, rankFor } from '../../shared/rules.ts';
import { api } from '../api.ts';
import { TierBadge } from '../art/Marks.tsx';
import { Chips, Link, Player, Problem, RankMeter, Waiting } from '../components/Bits.tsx';
import { MiniCard } from '../components/Card.tsx';
import { count, dateOf, plural } from '../format.ts';
import { useLoad, useTitle } from '../hooks.ts';

export function Finders({ mine }: { mine: string }) {
  useTitle('Finders');
  const [span, setSpan] = useState<'week' | 'all'>('week');
  const { data, problem, retry } = useLoad(() => api.leaders(span), [span]);
  const fresh = useLoad(() => api.gallery({ gems: false, sort: 'new' }), []);
  return (
    <main className="page finders">
      <div>
      <header>
        <h1>Finders</h1>
        <p>You score when a card you kept climbs. The earlier you kept it, the more it’s worth, so the way up this list is to spot things before everyone else does.</p>
      </header>
      <Chips label="Period" value={span} onChange={setSpan} options={[{ id: 'week', name: 'This week' }, { id: 'all', name: 'All time' }]} />
      {problem ? <Problem message={problem} onRetry={retry} /> : !data ? <Waiting /> : data.length === 0 ? (
        <p className="empty">Nobody has scored this week. It could be you.</p>
      ) : (
        <ol className="board">
          {data.map((leader, index) => (
            <li key={leader.player.id} data-mine={leader.player.id === mine || undefined}>
              <span className="place">{index + 1}</span>
              {leader.best ? <MiniCard card={leader.best} want={250} /> : <span className="pocket" />}
              <span className="who"><Player player={leader.player} /><small>{rankFor(leader.points).name}</small></span>
              <strong>{count(leader.points)}</strong>
            </li>
          ))}
        </ol>
      )}
      </div>
      {fresh.data && fresh.data.cards.length > 0 && (
        <section>
          <h2>Just climbed</h2>
          <ul className="pockets sheet">{fresh.data.cards.slice(0, 12).map((card) => <li key={card.id}><MiniCard card={card} /></li>)}</ul>
        </section>
      )}
    </main>
  );
}

export function ProfilePage({ id }: { id: string }) {
  const { data, problem, retry } = useLoad(() => api.profile(id), [id]);
  useTitle(data?.player.name ?? 'Player');
  if (problem) return <main className="page"><Problem message={problem} onRetry={retry} /></main>;
  if (!data) return <main className="page"><Waiting /></main>;
  const facts: [string, string][] = [
    ['Packs', count(data.packs)],
    ['Kept', count(data.kept)],
    ['Found first', count(data.found)],
    ['Eye', data.eye === null ? '—' : `${data.eye.toFixed(1)}×`],
  ];
  return (
    <main className="page profile">
      <header className="binder-head">
        <div>
          <h1>{data.player.name}</h1>
          <p className="fine">Digging since {dateOf(data.joined)}{data.streak > 1 && `, ${data.streak} Daily Fives in a row`}</p>
        </div>
        <RankMeter points={data.points} />
      </header>
      <dl className="numbers">
        {facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
      </dl>
      <p className="fine">
        {data.eye === null
          ? 'Eye appears after ten of their finds have faced a second player.'
          : `Eye: their finds win the next pack ${data.eye.toFixed(1)} times as often as chance would, over ${plural(data.judged, 'find')}.`}
      </p>
      {data.top.length > 0 && (
        <section>
          <h2>Top five</h2>
          <ol className="pockets five">{data.top.map((card) => <li key={card.id}><MiniCard card={card} want={500} /></li>)}</ol>
        </section>
      )}
      {data.best.length > 0 ? (
        <section>
          <h2>Rarest cards</h2>
          <p className="tiers">{TIERS.toReversed().filter((tier) => data.tiers[tier.id]! > 0).map((tier) => <span key={tier.id}><TierBadge tier={tier.id} /> {data.tiers[tier.id]}</span>)}</p>
          <ul className="pockets sheet">{data.best.map((card) => <li key={card.id}><MiniCard card={card} /></li>)}</ul>
        </section>
      ) : <p className="empty">Nothing kept yet. <Link to="/">Open a pack</Link></p>}
    </main>
  );
}
