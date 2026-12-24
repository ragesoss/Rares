/** The nine kinds of pack. Each theme draws from its own set of Commons categories (see veins.ts). */
export const THEMES = [
  { id: 'wild', name: 'Wild', line: 'Anything at all, from anywhere on Commons' },
  { id: 'creatures', name: 'Creatures', line: 'Fur, feathers, scales and compound eyes' },
  { id: 'paper', name: 'Ink & Paper', line: 'Maps, posters, prints and marginalia' },
  { id: 'longago', name: 'Long Ago', line: 'Early photographs and the people in them' },
  { id: 'sky', name: 'Look Up', line: 'Weather, moons and everything past them' },
  { id: 'places', name: 'Far Away', line: 'Ruins, dunes, ceilings and staircases' },
  { id: 'machines', name: 'Contraptions', line: 'Things with dials, gears and valves' },
  { id: 'small', name: 'Up Close', line: 'Crystals, spores and things under glass' },
  { id: 'handmade', name: 'Handmade', line: 'Masks, toys and things somebody made' },
] as const;

export type ThemeId = (typeof THEMES)[number]['id'];

export const isTheme = (value: unknown): value is ThemeId => THEMES.some((theme) => theme.id === value);
export const themeName = (id: string): string => THEMES.find((theme) => theme.id === id)?.name ?? 'Wild';
