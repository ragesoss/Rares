import { type FormEvent, useId, useState } from 'react';
import { COLOURS, GROUP_NAME_LENGTH, NICKNAME_LENGTH } from '../../shared/rules.ts';
import type { Me } from '../../shared/types.ts';
import { api } from '../api.ts';
import { navigate } from '../router.ts';
import { complain, setMe } from '../store.ts';
import { Dialog } from './Dialog.tsx';
import { Disc } from './Faces.tsx';

/** What friends call you, and which color you are. */
export function NameFields({ name, colour, onName, onColour }: {
  name: string;
  colour: number;
  onName: (name: string) => void;
  onColour: (colour: number) => void;
}) {
  const id = useId();
  return (
    <div className="name-fields">
      <label htmlFor={id}>What do they call you?</label>
      <div>
        <Disc who={{ id: 'me', name: name || '?', colour }} size={48} />
        <input id={id} value={name} onChange={(event) => onName(event.target.value)} maxLength={NICKNAME_LENGTH} autoComplete="nickname" required />
      </div>
      <div className="colours" role="radiogroup" aria-label="Your color">
        {Array.from({ length: COLOURS }, (_, index) => (
          <input key={index} type="radio" name={`${id}c`} checked={colour === index} aria-label={COLOUR_NAMES[index]} data-colour={index} onChange={() => onColour(index)} />
        ))}
      </div>
    </div>
  );
}
const COLOUR_NAMES = ['Blue', 'Green', 'Purple', 'Orange', 'Brown', 'Raspberry', 'Sky', 'Lime'];

export const useName = (me: Me) => {
  const [name, setName] = useState(me.nickname ?? '');
  const [colour, setColour] = useState(me.colour);
  return {
    fields: { name, colour, onName: setName, onColour: setColour },
    missing: name.trim() === '',
    /** Only if something changed, because everybody's groups get to see it. */
    save: async () => {
      if (name.trim() !== me.nickname || colour !== me.colour) setMe(await api.introduce(name, colour));
    },
  };
};

export function StartGroup({ me, onClose }: { me: Me; onClose: () => void }) {
  const named = useName(me);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const id = useId();
  const start = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || named.missing) return;
    setBusy(true);
    try {
      await named.save();
      const group = await api.makeGroup(title);
      setMe({ groups: me.groups + 1 });
      onClose();
      navigate(`/g/${group.code}`);
    } catch (error) {
      complain(error);
      setBusy(false);
    }
  };
  return (
    <Dialog title="Start a group" onClose={onClose}>
      <form className="form" onSubmit={start}>
        <p>Every day you’ll each keep one of the same five, and guess what the others kept. You get a link to send them.</p>
        <NameFields {...named.fields} />
        <div className="field">
          <label htmlFor={id}>And the group?</label>
          <input id={id} value={title} onChange={(event) => setTitle(event.target.value)} maxLength={GROUP_NAME_LENGTH} placeholder="Family, Thursday crew, 7B" autoComplete="off" />
        </div>
        <button type="submit" className="button button-big" disabled={named.missing} aria-disabled={busy}>Get the link</button>
      </form>
    </Dialog>
  );
}
