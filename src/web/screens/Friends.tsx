import { type FormEvent, type ReactNode, useState } from 'react';
import { GROUPS_EACH, GROUP_NAME_LENGTH, GROUP_SIZE, imageUrl } from '../../shared/rules.ts';
import type { Config, Group, GroupInvite, GroupSummary, Me, Reader } from '../../shared/types.ts';
import { api } from '../api.ts';
import { Icons } from '../art/Marks.tsx';
import { AnotherDevice, KnownElsewhere } from '../components/AnotherDevice.tsx';
import { Chips, Link, Problem, Waiting } from '../components/Bits.tsx';
import { Dialog } from '../components/Dialog.tsx';
import { Crew, Disc, lettersFor } from '../components/Faces.tsx';
import { NameFields, StartGroup, useName } from '../components/StartGroup.tsx';
import { copyText, count, shortDay } from '../format.ts';
import { useLoad, useLookAgain, useTitle } from '../hooks.ts';
import { navigate } from '../router.ts';
import { send } from '../share.ts';
import { complain, setMe, toast } from '../store.ts';
import { findings, list, missingIn, standing } from '../words.ts';

const NO_LINKS = 'This preview lives in your browser alone, so there’s no link to send. In the real game, this is where you’d get one.';

/** The chats you play in. */
export function Friends({ me, config }: { me: Me; config: Config }) {
  useTitle('Friends');
  const { data, setData, problem, retry } = useLoad(() => api.groups(), [me.id, me.groups]);
  useLookAgain(() => void api.groups().then(setData, () => {}));
  const [open, setOpen] = useState<'group' | 'name' | 'device' | null>(null);
  const close = () => setOpen(null);
  return (
    <main className="page friends">
      <header>
        <h1>Friends</h1>
        <p>Everybody keeps one of the same five pictures, and guesses what the others kept. Do that for a week and you’ll know things about each other.</p>
      </header>
      {problem ? <Problem message={problem} onRetry={retry} /> : !data ? <Waiting /> : (
        <>
          {data.length > 0 && <ul className="groups">{data.map((group) => <li key={group.code}><GroupCard group={group} me={me} /></li>)}</ul>}
          <div className="buttons">
            {data.length < GROUPS_EACH && (
              <button type="button" className="button button-big" onClick={() => setOpen('group')}><Icons.Plus size={20} /> Start {data.length > 0 ? 'another' : 'a'} group</button>
            )}
            {me.nickname && <button type="button" className="quiet" onClick={() => setOpen('name')}>They call you {me.nickname}. Change that</button>}
            {config.shareUrl && <button type="button" className="quiet" onClick={() => setOpen('device')}>Play on another device</button>}
          </div>
          {data.length === 0 && <p>Got a link from somebody? Open it, and you’re in their group.</p>}
        </>
      )}
      {open === 'group' && <StartGroup me={me} onClose={close} />}
      {open === 'name' && <Rename me={me} onClose={close} />}
      {open === 'device' && <AnotherDevice onClose={close} />}
    </main>
  );
}

function GroupCard({ group, me }: { group: GroupSummary; me: Me }) {
  return (
    <Link to={`/g/${group.code}`} className="group-card">
      <strong>{group.name}</strong>
      <Crew people={group.people} size={38} faded={(who) => !group.people.find((person) => person.id === who.id)?.chosen} />
      <span>{standing(group, me.id)}.{group.people.length === 1 && ' Send them the link.'}</span>
    </Link>
  );
}

function Rename({ me, onClose }: { me: Me; onClose: () => void }) {
  const named = useName(me);
  const save = (event: FormEvent) => {
    event.preventDefault();
    void named.save().then(onClose, complain);
  };
  return (
    <Dialog title="What friends call you" onClose={onClose}>
      <form className="form" onSubmit={save}>
        <NameFields {...named.fields} />
        <button type="submit" className="button button-big" disabled={named.missing}>Save</button>
        <p className="fine">Only people in your groups, and whoever you send a link to, ever see this name.</p>
      </form>
    </Dialog>
  );
}

// ── One group ───────────────────────────────────────────────────────────────

export function GroupPage({ code, me, config }: { code: string; me: Me; config: Config }) {
  const { data, setData, problem, retry } = useLoad(() => api.group(code), [code, me.id]);
  // Friends keep turning up while this is open, and at some point it's a new day.
  useLookAgain(() => void (data?.member && api.group(code).then(setData, () => {})));
  useTitle(data?.name || 'A group');
  if (problem) return <main className="page"><Problem message={problem} onRetry={retry} /></main>;
  if (!data) return <main className="page"><Waiting /></main>;
  return data.member
    ? <Inside group={data} me={me} config={config} onChange={setData} />
    : <Invitation group={data} me={me} config={config} onJoined={setData} />;
}

/** Where the link leads, for somebody new. */
function Invitation({ group, me, config, onJoined }: { group: GroupInvite; me: Me; config: Config; onJoined: (group: Group) => void }) {
  const named = useName(me);
  const [busy, setBusy] = useState(false);
  const [known, setKnown] = useState(false);
  const join = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || named.missing) return;
    setBusy(true);
    try {
      await named.save();
      const joined = await api.joinGroup(group.code);
      setMe({ groups: me.groups + 1 });
      onJoined(joined);
      if (!me.playedToday) navigate('/');
    } catch (error) {
      complain(error);
      setBusy(false);
    }
  };
  const names = list(group.people.map((person) => person.name));
  return (
    <main className="page invitation">
      <Crew people={group.people} size={52} most={GROUP_SIZE} />
      <h1>{group.name}</h1>
      <p className="lead-text">Five pictures a day. Everybody keeps one, and guesses who kept what. {names} {group.people.length === 1 ? 'is' : 'are'} in.</p>
      {group.full ? (
        <>
          <p>This group is full. {GROUP_SIZE} people is the most that can still know each other.</p>
          <Link to="/" className="button button-big">Play today’s five anyway</Link>
        </>
      ) : (
        <form className="form" onSubmit={join}>
          <NameFields {...named.fields} />
          <button type="submit" className="button button-big" disabled={named.missing} aria-disabled={busy}>I’m in</button>
          <p className="fine">No account, no email. Only this group sees that name.</p>
        </form>
      )}
      {config.shareUrl && <button type="button" className="quiet" onClick={() => setKnown(true)}>I’m one of them already</button>}
      {known && <KnownElsewhere onClose={() => setKnown(false)} />}
    </main>
  );
}

function Inside({ group, me, config, onChange }: { group: Group; me: Me; config: Config; onChange: (group: Group) => void }) {
  const [span, setSpan] = useState<'week' | 'ever'>('week');
  const [settings, setSettings] = useState(false);
  const letters = lettersFor(group.people);
  const personal = (id: string) => (id === me.id ? 'You' : group.people.find((person) => person.id === id)?.name ?? '');
  const others = group.people.filter((person) => person.id !== me.id);
  const missing = missingIn(group, me.id);
  const away = others.filter((person) => person.away);
  const known = findings(group, me.id);
  const url = config.shareUrl && `${config.shareUrl}/g/${group.code}`;
  const played = group.people.find((person) => person.id === me.id)?.chosen ?? me.playedToday;

  const invite = () => send(`${group.name} on Rare Commons: five pictures a day. Everybody keeps one, and guesses who kept what. Are you in?`, url);
  const call = (people: typeof others, what: string) => () => void send(`Rare Commons${group.number ? ` No. ${count(group.number)}` : ''}: ${list(people.map((person) => person.name), 6)}, ${what}.`, url);
  const scores = group[span].filter((reader) => reader.of > 0);

  return (
    <main className="page group">
      <header>
        <h1>{group.name}</h1>
        <button type="button" className="quiet" onClick={() => setSettings(true)}>Settings</button>
      </header>

      <section className="members">
        <ul>
          {group.people.toSorted((a, b) => Number(a.away) - Number(b.away)).map((person) => (
            <li key={person.id} data-chosen={person.chosen || undefined}>
              <Disc who={person} letters={letters.get(person.id)} size={56} faded={!person.chosen} />
              <strong>{person.id === me.id ? 'You' : person.name}</strong>
              <span>{person.chosen ? 'kept one' : person.away && person.id !== me.id ? 'away' : 'not yet'}</span>
            </li>
          ))}
        </ul>
        {others.length === 0 && <p>{config.shareUrl ? 'So far it’s only you. Send the link to a chat, and whoever opens it can join.' : NO_LINKS}</p>}
        <div className="buttons">
          {!played ? <Link to="/" className="button button-big">Play today’s five</Link>
            : missing.length > 0 && config.shareUrl && <button type="button" className="button button-big" onClick={call(missing, 'we’re waiting for you')}><Icons.Send size={20} /> Nudge {missing.length === 1 ? missing[0]!.name : `the other ${count(missing.length)}`}</button>}
          {config.shareUrl && group.people.length < GROUP_SIZE && (
            <button type="button" className={others.length === 0 && played ? 'button button-big' : 'button'} onClick={() => void invite()}><Icons.Friends size={20} /> {others.length === 0 ? 'Send the link' : 'Invite someone'}</button>
          )}
          {played && away.length > 0 && config.shareUrl && (
            <button type="button" className="quiet" onClick={call(away, 'we miss you')}>Ask {away.length === 1 ? away[0]!.name : `${count(away.length)} people`} back</button>
          )}
        </div>
      </section>

      {group.ever.some((reader) => reader.of > 0) && (
        <section className="readers">
          <header>
            <h2>Who reads the others best</h2>
            <Chips label="Period" value={span} onChange={setSpan} options={[{ id: 'week', name: 'This week' }, { id: 'ever', name: 'All time' }]} />
          </header>
          {scores.length === 0 ? <p>Nothing yet this week.</p> : (
            <ol>{scores.map((reader) => <Row key={reader.id} reader={reader} most={scores[0]!.right} name={personal(reader.id)} disc={<Disc who={group.people.find((person) => person.id === reader.id)!} letters={letters.get(reader.id)} size={36} />} />)}</ol>
          )}
          {!played && <p className="fine">Today joins in once you’ve had your guesses.</p>}
        </section>
      )}

      {known.length > 0 && (
        <section className="findings">
          <h2>What we know so far</h2>
          <ul>{known.map((line) => <li key={line}>{line}</li>)}</ul>
        </section>
      )}

      {group.days.length > 0 && (
        <section className="group-days">
          <h2>Lately</h2>
          {group.days.some((day) => !day.played) && <p className="fine">Play a day you’ve missed, and you’ll see who kept what.</p>}
          <ol>
            {group.days.map((day) => (
              <li key={day.day} data-unplayed={!day.played || undefined}>
                <Link to={`/day/${day.day}`}>No. {count(day.number)}<span>{shortDay(day.day)}{!day.played && '. Play it'}</span></Link>
                <ul>
                  {day.cards.map((card) => {
                    const here = day.picks.filter((pick) => pick.kept === card.id).flatMap((pick) => group.people.find((person) => person.id === pick.id) ?? []);
                    return (
                      <li key={card.id} data-kept={here.length > 0 || undefined}>
                        <img src={imageUrl(card, 250)} alt="" loading="lazy" draggable={false} />
                        {here.length > 0 && <span className="crew" role="img" aria-label={`Kept by ${list(here.map((person) => personal(person.id)), here.length)}`}>{here.map((person) => <Disc key={person.id} who={person} letters={letters.get(person.id)} size={24} />)}</span>}
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ol>
        </section>
      )}
      {settings && <Settings group={group} me={me} url={url} onChange={onChange} onClose={() => setSettings(false)} />}
    </main>
  );
}

function Row({ reader, most, name, disc }: { reader: Reader; most: number; name: string; disc: ReactNode }) {
  return (
    <li>
      {disc}
      <strong>{name}</strong>
      <i style={{ width: `${(reader.right / Math.max(1, most)) * 100}%` }} />
      <span>{count(reader.right)} <small>of {count(reader.of)}</small></span>
    </li>
  );
}

function Settings({ group, me, url, onChange, onClose }: { group: Group; me: Me; url: string | null; onChange: (group: Group) => void; onClose: () => void }) {
  const [name, setName] = useState(group.name);
  const [asking, setAsking] = useState<'leave' | 'link' | string | null>(null);
  const act = (work: () => Promise<void>) => () => void work().catch(complain);
  const leave = act(async () => {
    await api.leaveGroup(group.code);
    setMe({ groups: Math.max(0, me.groups - 1) });
    onClose();
    navigate('/friends', { replace: true });
  });
  const takeOut = (who: string) => act(async () => {
    await api.leaveGroup(group.code, who);
    const next = await api.group(group.code);
    if (next.member) onChange(next);
    setAsking(null);
  });
  const changeLink = act(async () => {
    const next = await api.changeLink(group.code);
    onChange(next);
    onClose();
    navigate(`/g/${next.code}`, { replace: true });
    toast('The old link has stopped working. Everybody who was in still is.');
  });
  return (
    <Dialog title="This group" onClose={onClose}>
      <form className="form" onSubmit={(event) => {
        event.preventDefault();
        void api.renameGroup(group.code, name).then((next) => { onChange(next); toast('Renamed for everybody.'); }, complain);
      }}>
        <div className="field field-row">
          <label htmlFor="group-name">Its name</label>
          <input id="group-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={GROUP_NAME_LENGTH} required autoComplete="off" />
          <button type="submit" className="button" disabled={name.trim() === '' || name.trim() === group.name}>Save</button>
        </div>
      </form>
      {url ? (
        <div className="field">
          <strong>Its link</strong>
          <p className="link-box">{url}</p>
          <div className="buttons">
            <button type="button" className="button" onClick={async () => toast((await copyText(url)) ? 'Copied' : 'Select the link and copy it by hand.')}><Icons.Copy size={18} /> Copy</button>
            {group.maker && (asking === 'link'
              ? <button type="button" className="button button-danger" onClick={changeLink}>Yes, make a new one</button>
              : <button type="button" className="quiet" onClick={() => setAsking('link')}>It got around. Change it</button>)}
          </div>
        </div>
      ) : <p>{NO_LINKS}</p>}
      {group.maker && group.people.length > 1 && (
        <div className="field">
          <strong>Take somebody out</strong>
          <ul className="take-out">
            {group.people.filter((person) => person.id !== me.id).map((person) => (
              <li key={person.id}>
                <Disc who={person} size={30} /> {person.name}
                {asking === person.id
                  ? <button type="button" className="button button-danger" onClick={takeOut(person.id)}>Yes, take {person.name} out</button>
                  : <button type="button" className="quiet" onClick={() => setAsking(person.id)}>Take out</button>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {asking === 'leave' ? (
        <div className="field">
          <p>You’ll need the link to come back.{group.people.length === 1 && ' There’s nobody else in here, so the group goes with you.'}</p>
          <div className="buttons"><button type="button" className="button button-danger" onClick={leave}>Leave the group</button><button type="button" className="quiet" onClick={() => setAsking(null)}>Stay</button></div>
        </div>
      ) : <button type="button" className="quiet" onClick={() => setAsking('leave')}>Leave this group</button>}
    </Dialog>
  );
}
