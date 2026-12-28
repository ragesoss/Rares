/**
 * The picture that people post: five numbered prints and the question, with nothing on it that gives
 * the answer away. Drawn in the browser, because the pictures are there already.
 */
import { type Place, TILTS, arrange, tableRatio } from '../shared/arrange.ts';
import { imageUrl } from '../shared/rules.ts';
import type { BlindCard } from '../shared/types.ts';

const SIZE = { width: 1080, height: 1350 };
const TABLE = { x: 40, y: 262, width: 1000, height: 846, gap: 38 };
const FRAME = 12;
const [PINK, INK, TOMATO] = ['#ff9ec4', '#1d1a5e', '#f0452c'];

export interface Post {
  cards: readonly (BlindCard & { author?: string; license?: string })[];
  /** "I", or whoever hosts. */
  who: string;
  /** Where to go with a guess. */
  address: string | null;
}

export async function drawPost({ cards, who, address }: Post): Promise<Blob> {
  const [pictures] = await Promise.all([
    Promise.all(cards.map((card) => load(imageUrl(card, 960)))),
    document.fonts.load('400 88px Shrikhand', 'Five pictures'),
    document.fonts.load('500 17px "Archivo Variable"', 'By'),
  ]);
  const canvas = document.createElement('canvas');
  Object.assign(canvas, SIZE);
  const pen = canvas.getContext('2d')!;
  pen.fillStyle = PINK;
  pen.fillRect(0, 0, SIZE.width, SIZE.height);

  pen.textBaseline = 'alphabetic';
  headline(pen, 'Five pictures.', 60, 120, 88);
  headline(pen, `${who} kept one.`, 60, 210, 88);
  headline(pen, 'Guess which.', 60, 1238, 88);
  pen.textAlign = 'right';
  headline(pen, 'Rare Commons', SIZE.width - 60, 1232, 38, TOMATO);
  pen.textAlign = 'left';

  const places = arrange(cards.map(tableRatio), TABLE.width, TABLE.height, TABLE.gap).map((place) => ({ ...place, x: place.x + TABLE.x, y: place.y + TABLE.y }));
  places.forEach((place, index) => print(pen, pictures[index]!, place, TILTS[index % TILTS.length]!));
  // The numbers go on last, so no neighbor covers one.
  places.forEach((place, index) => number(pen, index + 1, place));
  smallPrint(pen, cards, address);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The picture came out empty'))), 'image/jpeg', 0.9));
}

function load(address: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    // Without this, the browser wouldn't hand the finished picture over.
    image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`${address} won’t load`));
    image.src = address;
  });
}

/** One line in the display type, a little smaller if somebody has a long name. */
function headline(pen: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, color = INK): void {
  pen.fillStyle = color;
  pen.font = `400 ${size}px Shrikhand`;
  const width = pen.measureText(text).width;
  if (width > SIZE.width - 120) pen.font = `400 ${Math.floor((size * (SIZE.width - 120)) / width)}px Shrikhand`;
  pen.fillText(text, x, y);
}

function print(pen: CanvasRenderingContext2D, picture: HTMLImageElement, place: Place, tilt: number): void {
  const { width, height } = place;
  pen.save();
  pen.translate(place.x + width / 2, place.y + height / 2);
  pen.rotate((tilt * Math.PI) / 180);
  pen.shadowColor = 'rgb(29 26 94 / 0.34)';
  pen.shadowBlur = 34;
  pen.shadowOffsetY = 15;
  pen.fillStyle = '#fff';
  pen.beginPath();
  pen.roundRect(-width / 2, -height / 2, width, height, 14);
  pen.fill();
  pen.shadowColor = 'transparent';
  pen.beginPath();
  const [inner, tall] = [width - 2 * FRAME, height - 2 * FRAME];
  pen.roundRect(-inner / 2, -tall / 2, inner, tall, 5);
  pen.clip();
  const scale = Math.max(inner / picture.naturalWidth, tall / picture.naturalHeight);
  const [w, h] = [picture.naturalWidth * scale, picture.naturalHeight * scale];
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(picture, -w / 2, -h / 2, w, h);
  pen.restore();
}

function number(pen: CanvasRenderingContext2D, value: number, place: Place): void {
  const [x, y] = [place.x + 24, place.y + 22];
  const disc = (radius: number, color: string) => {
    pen.fillStyle = color;
    pen.beginPath();
    pen.arc(x, y, radius, 0, Math.PI * 2);
    pen.fill();
  };
  disc(44, '#fff');
  disc(38, TOMATO);
  pen.save();
  pen.fillStyle = '#fff';
  pen.font = '400 44px Shrikhand';
  pen.textAlign = 'center';
  pen.fillText(String(value), x - 2, y + 15);
  pen.restore();
}

/** Free pictures still have authors. */
function smallPrint(pen: CanvasRenderingContext2D, cards: Post['cards'], address: string | null): void {
  pen.fillStyle = INK;
  const credits = cards.flatMap(({ author, license }, index) => (author && license ? [`${index + 1} ${author.length > 46 ? `${author.slice(0, 44)}…` : author}, ${license}`] : []));
  const text = [...(credits.length ? [`Pictures: ${credits.join('.  ')}.`] : []), ...(address ? [`Play at ${address.replace(/^https?:\/\//, '')}`] : [])].join('  ');
  const words = text.split(' ');
  for (const size of [18, 16, 14, 12]) {
    pen.font = `500 ${size}px "Archivo Variable"`;
    const lines = wrap(pen, words, SIZE.width - 120);
    if (lines.length > 3 && size > 12) continue;
    lines.forEach((line, index) => pen.fillText(line, 60, 1284 + index * size * 1.25));
    return;
  }
}

function wrap(pen: CanvasRenderingContext2D, words: readonly string[], width: number): string[] {
  const lines = [''];
  for (const word of words) {
    const longer = `${lines.at(-1)}${lines.at(-1) ? ' ' : ''}${word}`;
    if (pen.measureText(longer).width > width && lines.at(-1)) lines.push(word);
    else lines[lines.length - 1] = longer;
  }
  return lines;
}
