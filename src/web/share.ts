import { copyText } from './format.ts';
import { toast } from './store.ts';

/** The phone's own share sheet where there is one, the clipboard everywhere else. */
export async function share(text: string, url: string | null): Promise<'shared' | 'copied' | 'no'> {
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try {
      await navigator.share({ text, url: url ?? undefined });
      return 'shared';
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return 'no';
    }
  }
  if (await copyText(url ? `${text}\n${url}` : text)) return 'copied';
  toast('Your browser wouldn’t let us copy that.');
  return 'no';
}

export async function passOn(pack: string, shareUrl: string): Promise<void> {
  const done = await share('I opened this pack of five pictures and kept one. Which would you keep?', `${shareUrl}/pack/${pack}`);
  if (done === 'copied') toast('Link copied. Paste it to a friend.');
}
