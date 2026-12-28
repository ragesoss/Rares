import { api } from '../api.ts';
import { copyText } from '../format.ts';
import { useLoad } from '../hooks.ts';
import { toast } from '../store.ts';
import { Problem, Waiting } from './Bits.tsx';
import { Dialog } from './Dialog.tsx';

/** A private link that makes another browser this player's, too. */
export function AnotherDevice({ onClose }: { onClose: () => void }) {
  const { data: link, problem, retry } = useLoad(async () => (await api.link()).url, []);
  return (
    <Dialog title="Play on another device" onClose={onClose}>
      <p>Open this link over there within 15 minutes, and you’ll be the same person in both places. Whatever you’ve done there comes along.</p>
      {problem ? <Problem message={problem} onRetry={retry} /> : !link ? <Waiting /> : (
        <>
          <p className="link-box">{link}</p>
          <button type="button" className="button" onClick={async () => toast((await copyText(link)) ? 'Copied' : 'Select the link and copy it by hand.')}>Copy the link</button>
        </>
      )}
      <p className="fine">It works once. Whoever opens it becomes you, so send it only to yourself.</p>
    </Dialog>
  );
}

/** For somebody whose friends know them already, in a browser that doesn't. */
export function KnownElsewhere({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="This browser doesn’t know you" onClose={onClose}>
      <p>That happens on a new phone, and when a chat app opens links in a browser of its own.</p>
      <p>Where you usually play, go to Friends and choose “Play on another device”. Open the link you get there in this browser, and you’re one person again.</p>
    </Dialog>
  );
}
