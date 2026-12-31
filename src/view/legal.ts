import feats from '../data/feats.json';
import legal from '../data/legal.json';
import { h } from './dom';
import { heading, openDialog } from './sheets';

/** Where the code lives. */
export const REPO = 'https://github.com/jralha/pf2-tactics';

export const link = (text: string, href: string) => h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, text);
const sorted = (names: string[]) => [...new Set(names)].sort().join(', ');

/** Everything in the game that comes from books under the older licence. */
function openGameContent(): [string, string][] {
  const old = feats.filter(f => legal.oglBooks.some(book => f.sourceBook.startsWith(book)));
  return [
    ['Monsters', `${sorted(legal.oglMonsters)}, with their statistics and abilities`],
    ['Spells', sorted(legal.oglSpells)],
    ['Armor rune', 'Rooting'],
    ['Druid orders', `${sorted(legal.oglOrders)}, with their order spells and first feats`],
    ['Kineticist', 'the class, its kinetic gates and junctions, Elemental Blasts and impulses'],
    ['Feats', sorted(old.map(f => `${f.name} (${f.className})`))],
  ];
}

/** Paizo's notice, the two rules licences and who made what. */
export function openLegal(onBack: () => void): void {
  openDialog('sheet legal', heading('Legal and credits'),
    h('div', { className: 'legal-body' },
      h('p', {}, 'PF2 Tactics is a free, unofficial fan game. It has no connection with Paizo Inc.'),
      h('h3', {}, 'Paizo'),
      h('p', {}, 'PF2 Tactics uses trademarks and/or copyrights owned by Paizo Inc., used under Paizo\'s Community Use Policy (', link('paizo.com/licenses/communityuse', 'https://paizo.com/licenses/communityuse'),
        '). We are expressly prohibited from charging you to use or access this content. PF2 Tactics is not published, endorsed, or specifically approved by Paizo. For more information about Paizo Inc. and Paizo products, visit ', link('paizo.com', 'https://paizo.com'), '.'),
      h('p', {}, 'This covers the names of places in the Pathfinder world. Pathfinder is a registered trademark of Paizo Inc.'),
      h('h3', {}, 'Contact'),
      h('p', {}, 'Made by João Ralha: ', link('github.com/jralha', 'https://github.com/jralha')),
      h('h3', {}, 'Source code'),
      h('p', {}, 'PF2 Tactics is open source. The program code is under the ', link('PolyForm Noncommercial License', `${REPO}/blob/master/LICENSE`), ', so you can use, change and share it for any noncommercial purpose. Read it or help out at ', link('github.com/jralha/pf2-tactics', REPO), '. That licence does not cover the rules, the art, the sound or Paizo\'s trademarks, which are described below.'),
      h('h3', {}, 'Which licence covers what'),
      h('p', {}, 'The program code is under the PolyForm Noncommercial License 1.0.0. The rules come from books published under two different licences. The rules listed under "Open Game License" below are used under that licence only. All the other game rules are used under the ORC License. Rules were checked against ', link('Archives of Nethys', 'https://2e.aonprd.com/'), '; many are reworded or simplified for this game.'),
      h('h3', {}, 'ORC License'),
      h('p', {}, 'Except for the Open Game Content listed below, this product is licensed under the ORC License located at the Library of Congress at TX 9-307-067 and available online at various locations including ', link('paizo.com/orclicense', 'https://paizo.com/orclicense'), '. All warranties are disclaimed as set forth therein.'),
      h('h4', {}, 'Attribution'),
      h('p', {}, 'This product is based on the following Licensed Material:'),
      h('ul', {}, Object.values(legal.orcBooks).map(line => h('li', {}, line))),
      h('p', {}, 'If you use our Licensed Material in your own published works, please credit us as follows: PF2 Tactics © 2026, Author: João Ralha.'),
      h('h4', {}, 'Reserved Material'),
      h('p', {}, 'The name PF2 Tactics, the program code, the interface and the artwork made for this game are Reserved Material under the ORC License. The program code is offered separately under the PolyForm Noncommercial License 1.0.0. Paizo\'s trademarks and the places of the Pathfinder world belong to Paizo and are not offered under the ORC License.'),
      h('h4', {}, 'Expressly Designated Licensed Material'),
      h('p', {}, 'None.'),
      h('h3', {}, 'Open Game License'),
      h('p', {}, 'These parts of the game are Open Game Content, and may only be used under the Open Game License version 1.0a, printed in full below:'),
      h('dl', {}, openGameContent().map(([what, names]) => h('div', {}, h('dt', {}, what), h('dd', {}, names)))),
      h('p', {}, 'Everything else is not Open Game Content. Trademarks, place names, artwork, the program code and the name PF2 Tactics are Product Identity. The program code is offered separately under the PolyForm Noncommercial License 1.0.0.'),
      h('details', {}, h('summary', {}, 'Open Game License version 1.0a and copyright notice'),
        legal.oglLicense.map(line => h('p', {}, line)), h('ul', {}, legal.oglCopyright.map(line => h('li', {}, line)))),
      h('h3', {}, 'Art, sound and fonts'),
      h('p', {}, 'Except for the models listed below, all of it is dedicated to the public domain (CC0 1.0) or made for this game. Most models are by Kay Lousberg (KayKit) and Quaternius, with some by CreativeTrio, Kenney, MiniPoly and Pichuliru, and particles by Kenney. Ground textures are by ambientCG, LuminousDragonGames, PamNawi, rubberduck, Screaming Brain Studios and Starry Skydancer. Fonts are by Sora Sagano.'),
      h('p', {}, 'These models are used under the ', link('Creative Commons Attribution 3.0 licence', 'https://creativecommons.org/licenses/by/3.0/'), ', resized and in part recoloured:'),
      h('ul', {}, legal.models.map(m => h('li', {}, link(m.title, `https://poly.pizza/m/${m.id}`), ` by ${m.author}`))),
      h('p', {}, 'Music is by RandomMind. Sounds are by artisticdude, cynicmusic, Darsycho, EmoPreben, HaelDB, Kenney, pauliuw, rubberduck, Someoneman, Sparklin Labs, Spring Spring, StarNinjas and thebardofblasphemy.')),
    h('footer', { className: 'sheet-foot' }, h('span', { className: 'spacer' }), h('button', { className: 'primary', onClick: onBack }, 'Back')));
}
