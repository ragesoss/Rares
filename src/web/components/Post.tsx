import { useEffect, useState } from 'react';
import { copyText } from '../format.ts';
import { type Post as Drawing, drawPost } from '../post.ts';
import { canSendPicture, sendPicture } from '../share.ts';
import { toast } from '../store.ts';
import { Icons } from '../art/Marks.tsx';
import { Problem, Waiting } from './Bits.tsx';
import { Dialog } from './Dialog.tsx';

/** The five as one picture, ready to go anywhere that takes pictures. */
export function PostDialog({ drawing, link, onClose }: {
  drawing: Omit<Drawing, 'address'>;
  /** Where people can play. Null when this copy has no address that anyone else could open. */
  link: string | null;
  onClose: () => void;
}) {
  const [picture, setPicture] = useState<{ file: File; url: string } | null>(null);
  const [failed, setFailed] = useState(0);
  /** Sending it didn't work out, so it has to go by hand. */
  const [byHand, setByHand] = useState(false);
  useEffect(() => {
    // Once more by itself, and after that only when somebody asks for it.
    if (failed > 1) return;
    let url: string | null = null;
    let live = true;
    drawPost({ ...drawing, address: link && new URL(link).host }).then(
      (blob) => {
        if (!live) return;
        url = URL.createObjectURL(blob);
        setPicture({ file: new File([blob], 'five-pictures.jpg', { type: 'image/jpeg' }), url });
      },
      (error: unknown) => {
        console.error(error);
        if (live) setFailed((count) => count + 1);
      },
    );
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [failed]);

  const text = `Five pictures. ${drawing.who} kept one. Guess which.${link ? `\nThe answer is in the game: ${link}` : ''}`;
  return (
    <Dialog title="Post the five" onClose={onClose}>
      <p>Post this anywhere people can comment, and let them call out a number.</p>
      <div className="post">
        {picture ? <img src={picture.url} alt="Five numbered pictures with the words: Five pictures. I kept one. Guess which." width={1080} height={1350} />
          : failed > 1 ? <Problem message="One of the pictures won’t load right now." onRetry={() => setFailed(0)} /> : <Waiting label="Drawing the picture" />}
      </div>
      {picture && (
        <div className="buttons">
          {canSendPicture(picture.file) && !byHand ? (
            <button type="button" className="button button-big" onClick={async () => setByHand(!(await sendPicture(picture.file, text)))}><Icons.Send size={20} /> Send it</button>
          ) : (
            <>
              <a className="button" href={picture.url} download={picture.file.name}><Icons.Save size={18} /> Save the picture</a>
              <button type="button" className="button" onClick={async () => toast((await copyText(text)) ? 'Copied. Paste it next to the picture.' : 'Your browser wouldn’t let us copy that.')}><Icons.Copy size={18} /> Copy the words</button>
            </>
          )}
        </div>
      )}
      <p className="fine">It doesn’t show which one you kept.{link && ' Anybody who follows the link keeps one too, and then guesses yours.'}</p>
    </Dialog>
  );
}
