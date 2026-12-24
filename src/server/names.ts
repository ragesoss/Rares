import { sample } from './context.ts';

/** Players get a two-word name instead of a text box, which keeps the leaderboard fit for everyone. */
const FIRST = `Amber Ashen Autumn Balmy Blithe Bold Brass Brisk Bronze Candlelit Candid Cedar Chalk Cinder Clever Cloudy Cobalt
Copper Coral Cosmic Crimson Curious Dapper Daring Dawn Distant Drowsy Dusty Early Eastern Electric Elegant Ember Emerald Faded
Feathered Festive Foggy Forgotten Frosted Gentle Gilded Glass Golden Granite Hazel Hidden Hushed Indigo Inky Iron Ivory Jade
Jaunty Keen Kindly Lacquered Lantern Lavender Linen Little Lively Lost Lucky Lunar Marble Mellow Merry Midnight Misty Modest
Mossy Nimble Northern Olive Opal Painted Paper Patient Pearl Peppered Pewter Plucky Polar Prismatic Quiet Quilted Rambling
Restless Rosy Roving Russet Rustic Saffron Salty Scarlet Secret Sepia Silent Silver Sleepy Smoky Solar Southern Spotted Starry
Steady Stormy Striped Sunlit Swift Tawny Thoughtful Tidal Tinted Topaz Tranquil Umber Unhurried Velvet Verdant Violet Wandering
Western Whistling Wild Windy Winter Wistful Woven`.split(/\s+/);

const SECOND = `Abacus Acorn Albatross Almanac Anchor Archive Armadillo Atlas Automaton Axolotl Badger Barometer Beacon Beetle Bell
Bison Bobbin Bookmark Bramble Button Cactus Camera Candle Capybara Cardinal Carousel Cicada Clock Cobbler Comet Compass Condor
Cormorant Crane Cricket Cuttlefish Dormouse Dragonfly Drum Easel Egret Falcon Fern Ferret Fiddle Finch Firefly Folio Fossil Fox
Gannet Gecko Glider Globe Goldfinch Gramophone Hare Harbour Harrier Hedgehog Heron Ibis Inkwell Jackdaw Jay Juniper Kestrel Kettle
Kingfisher Kite Lamplighter Lantern Lark Lemur Lens Lichen Lighthouse Lobster Locket Lynx Magnolia Magpie Mandolin Mantis Map
Marmot Marten Meteor Mollusc Moth Mushroom Narwhal Nautilus Newt Nightjar Ocelot Octopus Orchid Osprey Otter Owl Pangolin Parasol
Pelican Pendulum Penguin Periscope Piano Pigeon Plover Postcard Prism Puffin Quail Quill Rabbit Raven Reindeer Robin Rook Salamander
Sandpiper Seahorse Sextant Shell Skylark Snail Sparrow Spoon Squid Starling Stoat Stork Swallow Swift Tapir Teacup Telescope Tern
Thimble Thistle Toad Tortoise Trumpet Turnstone Typewriter Umbrella Urchin Viola Vole Walrus Weathervane Whale Wombat Wren Yak
Zeppelin Zither`.split(/\s+/);

export function inventName(random: () => number, taken: (name: string) => boolean): string {
  for (let attempt = 0; ; attempt++) {
    const first = sample(FIRST, random);
    const second = sample(SECOND, random);
    if (first === second) continue;
    const name = attempt < 20 ? `${first} ${second}` : `${first} ${second} ${2 + Math.floor(random() * 9_998)}`;
    if (!taken(name)) return name;
  }
}
