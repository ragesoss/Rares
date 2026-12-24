import { copyText } from './format.ts';
import { toast } from './store.ts';

/** Phones have a sheet with everybody's chats in it. On a desk there's the clipboard. */
const hasSheet = () => typeof navigator.share === 'function' && matchMedia('(pointer: coarse)').matches;

/** Closing the sheet again is an answer too. */
const changedTheirMind = (error: unknown) => error instanceof DOMException && error.name === 'AbortError';

/** Hand something to whatever the player chats with. Says what to do next when that is up to them. */
export async function send(text: string, url: string | null, next = 'Copied. Now paste it into your chat.'): Promise<void> {
  if (hasSheet()) {
    try {
      return await navigator.share({ text, url: url ?? undefined });
    } catch (error) {
      if (changedTheirMind(error)) return;
    }
  }
  toast((await copyText(url ? `${text}\n${url}` : text)) ? next : 'Your browser wouldn’t let us copy that.');
}

export const canSendPicture = (picture: File): boolean => hasSheet() && navigator.canShare?.({ files: [picture] }) === true;

/** Whether that went well. Changing one's mind counts. */
export async function sendPicture(picture: File, text: string): Promise<boolean> {
  try {
    await navigator.share({ files: [picture], text });
    return true;
  } catch (error) {
    if (changedTheirMind(error)) return true;
    toast('That didn’t work. Save the picture and post it by hand.');
    return false;
  }
}

/** The same five pictures, for anybody. */
export const passOn = (link: string, shareUrl: string | null): Promise<void> =>
  send('Five pictures. I kept one. Guess which.', shareUrl && `${shareUrl}/guess/${link}`);
