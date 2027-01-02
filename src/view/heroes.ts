import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { type Build, resolve, type Sheet } from '../rules/character';
import { BANNER, BOSS, BOTH_HANDS, STEEL_SHIELD, WEAPONS } from '../rules/gear';
import { buildsAt, type Plans } from '../rules/plans';
import { type ClipName, loadGltf } from './assets';
import { shade } from './terrain';
import { ball, box, flag, held, part } from './weapons';

// Every hero is put together from the parts in heroes.glb, which share one skeleton: a head, hat and colours for the class,
// a body for the armor, and whatever is in the hands.

const KIT = 'models/heroes.glb';
/** Board tiles per unit of the kit. */
const SCALE = 0.655;

/** Everything that decides how a hero looks. */
export interface Outfit { className: string; subclass: string; armor: string; weapon: string; other: string; runes: string[] }

export const outfitOf = (className: string, build: Build, sheet: Sheet): Outfit => ({
  className, subclass: build.subclass ?? '', armor: sheet.armor.name, weapon: sheet.loadout.weapon.name, other: sheet.loadout.other, runes: [...(build.weaponRunes ?? [])],
});

/** How a hero of the saved builds looks at a level. Creatures have no outfit. */
export function outfitAt(name: string, level: number, plans: Plans): Outfit | undefined {
  const chosen = buildsAt(plans, level)[name];
  if (!chosen) return undefined;
  const { build, sheet } = resolve(name, level, chosen);
  return outfitOf(name, build, sheet);
}

/** What a strip of colour on a model stands for. */
type Role = 'skin' | 'hair' | 'cloth' | 'cape' | 'trim' | 'metal' | 'leather' | 'pants' | 'boots' | 'fur';
type Colors = Partial<Record<Role, string>>;

/** The column and row of each strip in the models' palettes, eight across and four down. */
const STRIPS: Record<string, Record<string, Role>> = {
  barbarian: { '00': 'skin', 10: 'hair', '01': 'fur', 13: 'trim', 21: 'trim', 30: 'metal', 31: 'metal', 51: 'leather', 60: 'leather', 61: 'boots', 70: 'fur', 71: 'pants', 72: 'leather', 32: 'pants' },
  knight: { '00': 'skin', 10: 'hair', '01': 'cape', 21: 'metal', 30: 'metal', 40: 'pants', 60: 'leather', 70: 'trim', 71: 'cloth' },
  mage: { '00': 'skin', 72: 'skin', 10: 'hair', '01': 'cloth', 11: 'cloth', 21: 'cape', 30: 'metal', 40: 'trim', 50: 'leather', 71: 'pants', 32: 'boots', 22: 'cape' },
  ranger: { '00': 'skin', 10: 'hair', '01': 'cape', 11: 'leather', 30: 'metal', 50: 'cloth', 60: 'cloth', 70: 'leather', 72: 'leather', 71: 'pants', 32: 'boots', 51: 'leather', 61: 'leather' },
  rogue: { '00': 'skin', 10: 'hair', '01': 'cloth', 11: 'cape', 30: 'metal', 50: 'leather', 60: 'leather', 72: 'leather', 71: 'pants', 32: 'boots' },
};
/** On things to hold, the painted parts and wrappings take the hero's colours. */
const PAINTED: Record<string, Record<string, Role>> = {
  barbarian: { 22: 'cloth' }, knight: { 22: 'cloth' }, mage: { 22: 'cloth', 62: 'cape', 12: 'cape' }, ranger: { 12: 'cloth' }, rogue: {},
};

type Cut = 'Barbarian' | 'Knight' | 'Mage' | 'Ranger' | 'Rogue';
interface Suit { body: Cut; arms: Cut; legs: Cut; colors: Colors; /** Colours of the body that differ from the sleeves. */ chest?: Colors; extras?: ('studs' | 'pauldrons' | 'tabard')[]; helm?: boolean }
const suit = (body: Cut, arms: Cut, legs: Cut, colors: Colors, more: Partial<Suit> = {}): Suit => ({ body, arms, legs, colors, ...more });
export const SUITS: Record<string, Suit> = {
  'Padded Armor': suit('Mage', 'Rogue', 'Rogue', { leather: '#c9b68c', trim: '#c9b68c', boots: '#7b5a3e' }),
  'Leather Armor': suit('Rogue', 'Rogue', 'Rogue', { leather: '#6d4429', boots: '#5a3a26' }, { chest: { cloth: '#9a6538' } }),
  'Studded Leather': suit('Rogue', 'Rogue', 'Rogue', { leather: '#3f2c22', boots: '#3a2a22' }, { chest: { cloth: '#5e4030' }, extras: ['studs'] }),
  'Chain Shirt': suit('Rogue', 'Rogue', 'Rogue', { leather: '#7a5233' }, { chest: { cloth: '#8c98a4' } }),
  Hide: suit('Barbarian', 'Barbarian', 'Barbarian', { fur: '#6b5140', pants: '#8a6f55', leather: '#7a4a2c' }),
  'Scale Mail': suit('Knight', 'Rogue', 'Rogue', { metal: '#a9853f', leather: '#6a4429' }),
  'Chain Mail': suit('Knight', 'Knight', 'Mage', { metal: '#6f7c88', leather: '#5d3f2a' }),
  Breastplate: suit('Knight', 'Rogue', 'Rogue', { metal: '#a2afbc', leather: '#7a5233' }),
  'Splint Mail': suit('Knight', 'Knight', 'Knight', { metal: '#87705a', leather: '#4a3224' }, { extras: ['pauldrons', 'tabard'] }),
  'Half Plate': suit('Knight', 'Knight', 'Rogue', { metal: '#8895a2', leather: '#6a4429' }, { extras: ['pauldrons', 'tabard'], helm: true }),
  'Full Plate': suit('Knight', 'Knight', 'Knight', { metal: '#aab7c4', leather: '#6a4429' }, { extras: ['pauldrons', 'tabard'], helm: true }),
};

interface Look {
  /** What the class wears without armor. */
  clothes: Cut;
  head: string;
  hat?: string[];
  /** Headgear that goes on with half plate or full plate. */
  helm?: string[];
  cape?: string;
  colors: Colors & { skin: string; hair: string; cloth: string; cape: string; trim: string };
  extras?: Extra[];
  /** Height in board tiles, for the nameplate. */
  height?: number;
  cast: string;
}
type Extra = 'brim' | 'halo' | 'wings' | 'headband' | 'book' | 'quiver' | 'crest' | 'sash' | 'orb' | 'spirits' | 'feathers' | 'beret' | 'plume' | 'lute';

const PALE = '#f3c3a0', TAN = '#d99a6c', BROWN = '#9a5f3d', DEEP = '#6b4029';
export const LOOKS: Record<string, Look> = {
  Guardian: { clothes: 'Ranger', head: 'Knight_Head', hat: ['Knight_Helmet'], helm: ['Knight_Helmet', 'Knight_HelmetVisor'], colors: { skin: TAN, hair: '#4a3a32', cloth: '#2f5d95', cape: '#2f5d95', trim: '#8fa3b8' }, height: 1.5, cast: 'Block_Attack' },
  Champion: { clothes: 'Ranger', head: 'Rogue_Head', cape: 'Knight_Cape', colors: { skin: PALE, hair: '#e8c052', cloth: '#f3ead2', cape: '#f0e6cc', trim: '#e3b23c' }, extras: ['wings'], cast: 'Spellcast_Raise' },
  Fighter: { clothes: 'Ranger', head: 'OldKnight_Head', helm: ['Knight_Helmet'], colors: { skin: PALE, hair: '#7a4526', cloth: '#b5322c', cape: '#b5322c', trim: '#c98a45' }, extras: ['crest'], cast: 'Block_Attack' },
  Monk: { clothes: 'Barbarian', head: 'Barbarian_Head', colors: { skin: BROWN, hair: '#2a1f1c', cloth: '#e58a1f', cape: '#e58a1f', trim: '#f1d9a0', fur: '#e58a1f', pants: '#b4531c', leather: '#7a2f1c' }, extras: ['headband', 'sash'], cast: 'Spellcast_Raise' },
  Ranger: { clothes: 'Ranger', head: 'RogueHooded_Head', cape: 'Ranger_Cape', colors: { skin: TAN, hair: '#a5522b', cloth: '#7d8f45', cape: '#3f7a38', trim: '#a7a05a' }, extras: ['quiver'], cast: 'Block_Attack' },
  Rogue: { clothes: 'Rogue', head: 'RogueHooded_Head', hat: ['RogueHooded_Mask'], cape: 'Rogue_Cape', colors: { skin: PALE, hair: '#2c2430', cloth: '#4c3a66', cape: '#392a4f', trim: '#8a6fb0', leather: '#3b2c33', boots: '#2e2429', pants: '#3a3340' }, cast: 'Throw' },
  Investigator: { clothes: 'Mage', head: 'Ranger_Head', colors: { skin: PALE, hair: '#5b3420', cloth: '#7d4a35', cape: '#b88a4a', trim: '#d8bf8f', leather: '#4a2f24', pants: '#4b4038' }, extras: ['brim'], height: 1.5, cast: 'Throw' },
  Cleric: { clothes: 'Mage', head: 'OldMage_Head', cape: 'Mage_Cape', colors: { skin: DEEP, hair: '#2b1b18', cloth: '#f2ecdc', cape: '#d9a530', trim: '#e0ae3a', leather: '#b07a35', pants: '#cfc4a8', boots: '#8a6238' }, extras: ['halo'], cast: 'Spellcast_Raise' },
  Druid: { clothes: 'Ranger', head: 'Barbarian_Head', hat: ['Barbarian_BearHat'], cape: 'Ranger_Cape', colors: { skin: TAN, hair: '#a45f2c', cloth: '#5f7d3a', cape: '#3f6b34', trim: '#d8c79a', fur: '#7b5a3f', leather: '#6a4a2e' }, height: 1.6, cast: 'Spellcast_Raise' },
  Magus: { clothes: 'Mage', head: 'Mage_Head', cape: 'Mage_Cape', colors: { skin: PALE, hair: '#cfd8e6', cloth: '#1f6f7d', cape: '#153f56', trim: '#7fd6e0', leather: '#3f4b63', pants: '#22384a', boots: '#2f3c50' }, extras: ['book'], cast: 'Spellcast_Shoot' },
  Wizard: { clothes: 'Mage', head: 'Barbarian_Head', hat: ['Mage_Hat'], cape: 'Mage_Cape', colors: { skin: PALE, hair: '#e6e6ea', cloth: '#4b45a0', cape: '#8a2f86', trim: '#d9c46a', leather: '#c07a2c' }, height: 1.85, cast: 'Spellcast_Shoot' },
  Kineticist: { clothes: 'Ranger', head: 'OldRogue_Head', colors: { skin: DEEP, hair: '#ff8a2a', cloth: '#e9dcc0', cape: '#e2562a', trim: '#ffb45a', leather: '#5a4638' }, extras: ['orb'], cast: 'Spellcast_Shoot' },
  Commander: { clothes: 'Ranger', head: 'Ranger_Head', cape: 'Knight_Cape', colors: { skin: BROWN, hair: '#1f1a1a', cloth: '#2f8f83', cape: '#1f5f63', trim: '#f0c564', leather: '#5a3a26', pants: '#3a4448', boots: '#3a2a22' }, extras: ['beret'], height: 1.5, cast: 'Block_Attack' },
  Bard: { clothes: 'Rogue', head: 'Rogue_Head', cape: 'Rogue_Cape', colors: { skin: TAN, hair: '#8a3b22', cloth: '#c2386f', cape: '#f0b23e', trim: '#ffe49a', leather: '#6a3f2a', pants: '#2c6470', boots: '#5a3324' }, extras: ['plume', 'lute'], height: 1.6, cast: 'Spellcast_Raise' },
  Animist: { clothes: 'Mage', head: 'OldRogue_Head_Hooded', cape: 'Rogue_Cape', colors: { skin: BROWN, hair: '#d9d3cc', cloth: '#b25f6e', cape: '#40355a', trim: '#7fe8d2', leather: '#5a3f4a', pants: '#3a3148', boots: '#33283a' }, extras: ['spirits', 'feathers', 'sash'], height: 1.55, cast: 'Spellcast_Raise' },
};

/** Colours that follow the subclass, by class. A name matches the start of the subclass. */
const ACCENTS: Record<string, Record<string, Colors>> = {
  Kineticist: {
    Air: { cape: '#cfe8f2', hair: '#eaf6fb' }, Earth: { cape: '#a5743c', hair: '#8a5a32' }, Fire: { cape: '#e2562a', hair: '#ff8a2a' },
    Metal: { cape: '#8f9dab', hair: '#c3ccd6' }, Water: { cape: '#2f7fd0', hair: '#58b4ea' }, Wood: { cape: '#4f9a3c', hair: '#86c24f' },
  },
  Animist: { Medium: { cloth: '#6b5a8c', cape: '#2c2844', trim: '#c9a6ff' }, Seer: { cloth: '#d8cdb8', cape: '#5a6a8c', trim: '#ffe9a0' }, Shaman: { cloth: '#8c6a3f', cape: '#3f5a48', trim: '#9df07a' } },
  Bard: {
    Warrior: { cloth: '#b5402c', cape: '#4a4f5c', pants: '#4a3a36' }, Enigma: { cloth: '#4b4a9c', cape: '#2f9a94', pants: '#2f2f52' }, Polymath: { cloth: '#2f8a6a', cape: '#e07b39', pants: '#5a4632' },
    Trickster: { cloth: '#7a3fa0', cape: '#9ccc4a', pants: '#33264a' }, Zoophonia: { cloth: '#8a6a34', cape: '#5f8f3c', pants: '#4f4430' },
  },
  Cleric: { 'Cloistered Cleric (harmful font)': { cloth: '#4a3b4e', cape: '#8c2438', trim: '#b8a6bd', pants: '#352b39' }, 'Warpriest (harmful font)': { cloth: '#4a3b4e', cape: '#8c2438', trim: '#b8a6bd', pants: '#352b39' } },
  Champion: {
    Liberation: { cape: '#3f8fc9' }, Redemption: { cape: '#5fae6a' }, Grandeur: { cape: '#f0c23c' }, Obedience: { cape: '#6a3f9a', cloth: '#d8d0e4' },
    Desecration: { cape: '#5a1f2c', cloth: '#4d4248', trim: '#a33b3b', hair: '#d8d4dc' }, Iniquity: { cape: '#7f1d1d', cloth: '#352f36', trim: '#8a8290', hair: '#2f2a30' },
  },
  Druid: { Storm: { cape: '#3f6fa8' }, Untamed: { cape: '#8a5a32' }, Flame: { cape: '#c4512a' }, Stone: { cape: '#7f7a72' }, Wave: { cape: '#2f8f9a' } },
  Monk: {
    Dragon: { cloth: '#c23a2a', fur: '#c23a2a', cape: '#c23a2a', pants: '#7a231c' }, Crane: { cloth: '#ece8dc', fur: '#ece8dc', cape: '#4f86b8', pants: '#4f86b8' }, Wolf: { cloth: '#7f8a96', fur: '#7f8a96', cape: '#4c5560', pants: '#4c5560' },
    Mountain: { cloth: '#7a9a4a', fur: '#7a9a4a', cape: '#5a4a34', pants: '#5a4a34' }, 'Open Hand': { cloth: '#3f5f9a', fur: '#3f5f9a', cape: '#2a3f6a', pants: '#2a3f6a' }, 'Qi Adept': { cloth: '#e8c84a', fur: '#e8c84a', cape: '#7a4fa8', pants: '#7a4fa8' },
    'Monastic Weapons': { cloth: '#8a3f6a', fur: '#8a3f6a', cape: '#4f2440', pants: '#4f2440' },
  },
  Wizard: {
    'Battle Magic': { cloth: '#a8352f', cape: '#5f1f2a' }, 'Ars Grammatica': { cloth: '#3f5fb0', cape: '#c9a23c' }, 'The Boundary': { cloth: '#3a3450', cape: '#6a8f7a' }, 'Civic Wizardry': { cloth: '#7a6a4a', cape: '#a8562f' },
    Mentalism: { cloth: '#b0568f', cape: '#5a3a80' }, 'Protean Form': { cloth: '#4f8a4a', cape: '#8a4f2f' }, 'Breathtaking Influence': { cloth: '#c0862f', cape: '#8a2f4a' }, 'Keen Inquiry': { cloth: '#4a7f8f', cape: '#d0c08a' },
    'Nexian Spaces': { cloth: '#2f3f7a', cape: '#3fb0b0' }, 'Quantic Control': { cloth: '#2f7a7a', cape: '#d0703a' },
  },
};

/** The glow of a rune. The first that fits is shown. */
const GLOWS: [RegExp, string][] = [
  [/^Flaming/, '#ff6a1a'], [/^Frost/, '#6fc8ff'], [/^Shock/, '#ffe04a'], [/^Corrosive/, '#8fe83a'], [/^Astral/, '#e6dcff'], [/^Decaying/, '#a04ae0'], [/^Thundering/, '#9ab4ff'], [/^Impactful/, '#ff6ad0'],
  [/^Wounding/, '#d02030'], [/\(fire\)$/, '#ff6a1a'], [/\(cold\)$/, '#6fc8ff'], [/\(electricity\)$/, '#ffe04a'], [/\(acid\)$/, '#8fe83a'], [/\(sonic\)$/, '#9ab4ff'],
];

/** How far a weapon in one hand leans up and out. */
const TIP = 0.8, TILT = 0.5;

const palettes = new Map<string, THREE.Texture>();
/** A copy of a palette with some strips in other colours. Each keeps its shading from light to dark. */
function repaint(source: THREE.Texture, name: string, strips: Record<string, Role>, colors: Colors): THREE.Texture {
  const changes = Object.entries(strips).filter(([, role]) => colors[role]).map(([strip, role]) => [strip, colors[role]!]);
  const key = `${name} ${changes.join(' ')}`;
  let texture = palettes.get(key);
  if (texture) return texture;
  const picture = source.image as ImageBitmap, canvas = document.createElement('canvas');
  canvas.width = picture.width; canvas.height = picture.height;
  const context = canvas.getContext('2d')!, w = canvas.width / 8, tall = canvas.height / 4;
  context.drawImage(picture, 0, 0);
  for (const [strip, color] of changes) {
    const at = [Number(strip[0]) * w, Number(strip[1]) * tall] as const, shades = context.createLinearGradient(0, at[1], 0, at[1] + tall), base = new THREE.Color(color);
    const mix = (other: string, amount: number) => `#${base.clone().lerp(new THREE.Color(other), amount).getHexString()}`;
    shades.addColorStop(0, mix('#fff6e0', 0.3));
    shades.addColorStop(0.45, color);
    shades.addColorStop(1, mix('#1c1230', 0.5));
    context.fillStyle = shades;
    context.fillRect(at[0], at[1], w, tall);
  }
  texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  palettes.set(key, texture);
  return texture;
}

const material = (mesh: THREE.Mesh) => mesh.material as THREE.MeshStandardMaterial;
function paint(mesh: THREE.Mesh, table: Record<string, Record<string, Role>>, colors: Colors): void {
  const name = material(mesh).name.replace(/1$/, ''), map = material(mesh).map;
  if (!map || !table[name]) return;
  mesh.material = material(mesh).clone();
  material(mesh).map = repaint(map, material(mesh).name, table[name], colors);
}

/** The animations that suit what a hero holds. */
export function clipsFor({ className, subclass, weapon, other }: Outfit): Partial<Record<ClipName, string>> {
  const w = WEAPONS[weapon], cast = LOOKS[className]?.cast ?? 'Spellcast_Raise';
  const clips = (idle: string, attack: string) => ({ idle, walk: 'Walking_A', attack, cast, hit: 'Hit_A', death: 'Death_A' });
  if (!w || w.unarmed) return clips('Unarmed_Idle', subclass === 'Dragon' ? 'Unarmed_Melee_Attack_Kick' : 'Unarmed_Melee_Attack_Punch_A');
  if (w.group === 'dart') return clips('Unarmed_Idle', 'Throw');
  if (w.rangeIncrement > 0) return clips('Idle', '2H_Ranged_Shoot');
  if (w.hands === 2 || other === BOTH_HANDS) return clips('2H_Melee_Idle', w.type === 'P' ? '2H_Melee_Attack_Stab' : /^[BP]/.test(w.type) ? '2H_Melee_Attack_Chop' : '2H_Melee_Attack_Slice');
  if (WEAPONS[other]) return clips('Idle', 'Dualwield_Melee_Attack_Slice');
  return clips('Idle', w.type[0] === 'B' ? '1H_Melee_Attack_Chop' : w.type[0] === 'P' ? '1H_Melee_Attack_Stab' : '1H_Melee_Attack_Slice_Diagonal');
}

export const isHero = (name: string): boolean => name in LOOKS;
export const heroHeight = (className: string): number => LOOKS[className]?.height ?? 1.42;

export interface HeroModel { /** A bow in the hand, for `aim`. */ bow?: THREE.Object3D; model: THREE.Group; animations: THREE.AnimationClip[]; clips: Partial<Record<ClipName, string>> }

/** The parts of the kit a hero is made of, and the colours of each. */
export function partsOf(outfit: Outfit) {
  const look = LOOKS[outfit.className];
  const accents = Object.entries(ACCENTS[outfit.className] ?? {}).find(([name]) => outfit.subclass.startsWith(name))?.[1];
  const own: Colors = { ...look.colors, ...accents }, clothes = look.clothes;
  const worn = SUITS[outfit.armor] ?? suit(clothes, clothes, clothes, {}), hat = worn.helm && look.helm ? look.helm : look.hat ?? [];
  const colors = { ...own, ...worn.colors };
  const wanted = new Map<string, Colors>([
    [`${worn.body}_Body`, { ...colors, ...worn.chest }], ...['ArmLeft', 'ArmRight'].map((n): [string, Colors] => [`${worn.arms}_${n}`, colors]), ...['LegLeft', 'LegRight'].map((n): [string, Colors] => [`${worn.legs}_${n}`, colors]),
    [look.head, own], ...hat.map((n): [string, Colors] => [n, { ...own, metal: worn.colors.metal ?? '#8794a1' }]), ...(look.cape ? [[look.cape, own] as [string, Colors]] : []),
    ...(look.extras?.includes('quiver') ? [['Ranger_Quiver', own] as [string, Colors]] : []),
  ]);
  return { look, worn, own, hat, wanted };
}

/** Dress a hero. The model stands on its origin and faces +Z, sized for the board. */
export async function dress(outfit: Outfit): Promise<HeroModel> {
  const gltf = await loadGltf(KIT), { look, worn, own, hat, wanted } = partsOf(outfit);
  const model = SkeletonUtils.clone(gltf.scene) as THREE.Group, gone: THREE.Object3D[] = [], items = new Map<string, THREE.Mesh>(), bones = new Map<string, THREE.Object3D>();
  model.traverse(node => {
    // The loader leaves dots out of names.
    if (node instanceof THREE.Bone) bones.set(node.name.replace('.', ''), node);
    if (!(node instanceof THREE.Mesh)) return;
    if (node.name.startsWith('item_')) { items.set(node.name.slice(5), node); return; }
    const paints = wanted.get(node.name);
    if (paints) paint(node, STRIPS, paints); else gone.push(node);
  });
  const shelf = model.getObjectByName('Items');
  if (shelf) gone.push(shelf);
  for (const node of gone) node.removeFromParent();
  for (const mesh of items.values()) paint(mesh, PAINTED, own);
  shade(model);
  for (const mesh of items.values()) shade(mesh);

  const helmed = hat.includes('Knight_Helmet');
  for (const extra of [...(look.extras ?? []), ...(worn.extras ?? [])]) adorn(extra, bones, own, worn, helmed, !!look.cape, items);
  const glow = GLOWS.find(([rune]) => outfit.runes.some(name => rune.test(name)))?.[1];
  const shoots = (WEAPONS[outfit.weapon]?.rangeIncrement ?? 0) > 0 && WEAPONS[outfit.weapon].group === 'bow';
  const hands: [side: 'r' | 'l', item: string][] = shoots ? [['l', outfit.weapon]] : [['r', outfit.weapon], ['l', outfit.other]];
  for (const [side, item] of hands) {
    // Hands at rest point forwards, so a weapon in one hand is tipped up where it can be seen.
    const thing = held(item, side, items, SHIELDS[outfit.className]);
    if (!thing) continue;
    if (WEAPONS[item]?.hands === 1 && outfit.other !== BOTH_HANDS) thing.rotation.set(TILT, 0, side === 'r' ? TIP : -TIP);
    if (item === BANNER) thing.rotation.set(0, 0, side === 'r' ? Math.PI / 2 : -Math.PI / 2);
    if (glow && item !== BANNER && item !== STEEL_SHIELD && item !== BOSS) kindle(thing, glow);
    // A Commander ties the banner to the weapon unless it has a pole of its own.
    if (outfit.className === 'Commander' && item === outfit.weapon && outfit.other !== BANNER) { const colors = new THREE.Group().add(...flag(0.34, 0.26, WEAPONS[item]?.hands === 2 && !shoots ? 0.85 : 0.5)); colors.rotation.y = Math.PI / 2; colors.name = 'banner'; thing.add(colors); }
    bones.get(`handslot${side}`)?.add(thing);
  }
  model.scale.setScalar(SCALE);
  const bow = shoots ? bones.get('handslotl')?.getObjectByName('bow') : undefined;
  return { bow, model, animations: gltf.animations, clips: clipsFor(outfit) };
}

/** Hold a bow upright. The arms turn over between resting and shooting. */
export function aim(bow: THREE.Object3D, shooting: boolean): void {
  const rest = (bow.userData.rest ??= bow.quaternion.clone()) as THREE.Quaternion;
  bow.quaternion.copy(rest);
  if (shooting) bow.rotateX(Math.PI / 2);
}

/** The shape of shield each class carries. */
export const SHIELDS: Record<string, string> = { Guardian: 'shield_square_color', Champion: 'shield_badge_color', Commander: 'shield_square_color', Fighter: 'shield_round_color', Cleric: 'shield_badge_color', Magus: 'shield_badge_color', Bard: 'shield_round_color' };

/** Wrap a weapon in light. */
function kindle(thing: THREE.Object3D, color: string): void {
  const meshes: THREE.Mesh[] = [];
  thing.traverse(node => { if (node instanceof THREE.Mesh) meshes.push(node); });
  for (const mesh of meshes) {
    const aura = new THREE.Mesh(mesh.geometry, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false }));
    aura.scale.set(1.18, 1.03, 1.18);
    aura.castShadow = false;
    mesh.add(aura);
  }
}

/** A small ghost: a bright drop with two dark eyes and a glow around it. */
function wisp(size: number, color: string): THREE.Group {
  const light = (geometry: THREE.BufferGeometry, more: THREE.MeshBasicMaterialParameters = {}) => new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.35), ...more }));
  const body = light(new THREE.SphereGeometry(size, 10, 8)), tail = light(new THREE.ConeGeometry(size * 0.85, size * 2, 8)), glow = light(new THREE.SphereGeometry(size * 1.6, 10, 8), { color, transparent: true, opacity: 0.28, blending: THREE.AdditiveBlending, depthWrite: false });
  tail.position.set(0, size * 1.05, -size * 0.25);
  tail.rotation.x = -0.3;
  const eyes = [-1, 1].map(side => { const eye = light(new THREE.SphereGeometry(size * 0.2, 6, 5), { color: '#241a38' }); eye.position.set(side * size * 0.36, size * 0.1, size * 0.88); eye.scale.y = 1.5; return eye; });
  return new THREE.Group().add(body, tail, glow, ...eyes);
}

/** Small things made in code. The chest and head bones stand upright, with +Z in front. */
function adorn(extra: Extra | 'studs' | 'pauldrons' | 'tabard', bones: Map<string, THREE.Object3D>, own: Colors, worn: Suit, helmed: boolean, caped: boolean, items: Map<string, THREE.Mesh>): void {
  const put = (bone: string, ...parts: THREE.Object3D[]) => bones.get(bone)?.add(...parts);
  const cloth = own.cloth!, trim = own.trim!, metal = worn.colors.metal ?? '#a3aeb9';
  switch (extra) {
    case 'brim': {
      const hat = new THREE.Group().add(part(new THREE.CylinderGeometry(0.72, 0.78, 0.06, 14), cloth), part(new THREE.CylinderGeometry(0.4, 0.5, 0.34, 12), cloth, { y: 0.19 }), part(new THREE.CylinderGeometry(0.5, 0.51, 0.1, 12), own.cape!, { y: 0.07 }));
      hat.position.set(0, 0.78, -0.02);
      hat.rotation.x = -0.08;
      put('head', hat);
      break;
    }
    // A soft cap pulled to one side, with a badge and a plume.
    case 'beret': if (!helmed) put('head', part(new THREE.CylinderGeometry(0.53, 0.5, 0.12, 14), own.cape!, { y: 0.74 }), part(new THREE.SphereGeometry(0.58, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), cloth, { y: 0.78, x: 0.06, rz: -0.18 }), ball(0.08, trim, { x: -0.3, y: 0.78, z: 0.44 }), box(0.06, 0.42, 0.12, trim, { x: -0.42, y: 1.02, z: 0.1, rx: -0.4, rz: 0.35 })); break;
    // A broad hat worn aslant, with a long curling feather.
    case 'plume': {
      const hat = new THREE.Group().add(part(new THREE.CylinderGeometry(0.74, 0.7, 0.05, 16), cloth), part(new THREE.CylinderGeometry(0.36, 0.48, 0.3, 12), cloth, { y: 0.16 }), part(new THREE.CylinderGeometry(0.485, 0.495, 0.08, 12), own.cape!, { y: 0.06 }),
        ...[0, 1, 2, 3, 4].map(i => box(0.05, 0.25, 0.15 - i * 0.015, i % 2 ? trim : '#fff6dc', { x: -0.44 - i * 0.03, y: 0.24 + i * 0.13 - i * i * 0.022, z: 0.12 - i * 0.16, rx: -0.5 - i * 0.24 })));
      hat.position.set(0, 0.78, -0.02);
      hat.rotation.set(-0.08, 0, 0.14);
      if (!helmed) put('head', hat);
      break;
    }
    // Slung across the back, over the cape.
    case 'lute': {
      const lute = new THREE.Group(), bowl = part(new THREE.SphereGeometry(0.27, 12, 8), '#a5632c'), face = part(new THREE.CylinderGeometry(0.25, 0.25, 0.03, 14), '#e0b06a', { z: -0.07, rx: Math.PI / 2 });
      bowl.scale.set(1, 1.2, 0.5);
      face.scale.set(1, 1, 1.18);
      lute.add(bowl, face, part(new THREE.CylinderGeometry(0.075, 0.075, 0.035, 10), '#4a2a18', { y: 0.05, z: -0.08, rx: Math.PI / 2 }), box(0.07, 0.62, 0.05, '#5a3320', { y: 0.56, z: -0.05 }), box(0.11, 0.2, 0.05, trim, { y: 0.93, z: -0.01, rx: 0.4 }), box(0.03, 0.72, 0.01, '#fff3d0', { y: 0.33, z: -0.095 }), box(0.16, 0.03, 0.03, '#4a2a18', { y: -0.13, z: -0.09 }));
      lute.position.set(-0.12, 0.05, -0.56);
      lute.rotation.z = -1.02;
      lute.scale.setScalar(1.3);
      put('chest', lute);
      break;
    }
    case 'halo': put('head', part(new THREE.TorusGeometry(0.4, 0.035, 5, 18), trim, { y: 1.12, rx: Math.PI / 2 })); break;
    case 'wings': put('head', part(new THREE.CylinderGeometry(0.53, 0.53, 0.09, 14, 1, true), trim, { y: 0.66, z: 0.01 }), ...[-1, 1].flatMap(side => [0, 1, 2].map(i => box(0.05, 0.34 - i * 0.07, 0.11, i ? '#fffaf0' : trim, { x: side * 0.56, y: 0.84 - i * 0.05, z: -0.02 - i * 0.12, rx: -0.45 - i * 0.2, rz: -side * 0.18 })))); break;
    case 'headband': put('head', part(new THREE.CylinderGeometry(0.505, 0.505, 0.11, 14, 1, true), own.cape!, { y: 0.56, z: 0.01 }), box(0.09, 0.34, 0.04, own.cape!, { x: 0.1, y: 0.42, z: -0.53, rz: 0.25 }), box(0.09, 0.28, 0.04, own.cape!, { x: -0.04, y: 0.42, z: -0.53, rz: -0.2 })); break;
    case 'crest': if (helmed) put('head', ...[0, 1, 2, 3].map(i => box(0.12, 0.3, 0.24, cloth, { y: 1.13 - i * i * 0.025, z: 0.2 - i * 0.19, rx: -0.3 * i }))); break;
    case 'sash': put('chest', part(new THREE.TorusGeometry(0.36, 0.055, 5, 14), own.cape!, { y: -0.04, rx: Math.PI / 2, ry: 0.55 })); break;
    case 'orb': put('chest', ball(0.17, own.cape!, { x: 0.78, y: 0.72, z: -0.1 }), ball(0.11, own.hair!, { x: -0.76, y: 0.95, z: -0.05 }), ball(0.08, own.trim!, { x: 0.62, y: 1.1, z: -0.3 })); break;
    // Three small ghosts around the shoulders.
    case 'spirits': put('chest', ...([[0.8, 0.62, -0.12, 0.17], [-0.8, 0.86, -0.06, 0.14], [0.5, 1.22, -0.34, 0.11]] as const).map(([x, y, z, size]) => wisp(size, trim).translateX(x).translateY(y).translateZ(z))); break;
    case 'feathers': put('head', ...[0, 1, 2].map(i => box(0.07, 0.36 - i * 0.05, 0.03, i === 1 ? cloth : trim, { x: 0.42 + i * 0.04, y: 0.98 - i * 0.1, z: 0.12 - i * 0.14, rx: -0.35 - i * 0.2, rz: -0.35 - i * 0.12 }))); break;
    case 'book': {
      const book = items.get('spellbook_closed')?.clone();
      if (book) { book.position.set(-0.42, 0.02, 0.05); book.rotation.set(0, Math.PI / 2, 0.15); book.scale.setScalar(0.8); put('hips', book); }
      break;
    }
    case 'studs': put('chest', ...[-0.22, 0, 0.22].flatMap(x => [0.02, -0.16].map(y => ball(0.035, '#d8dde2', { x, y, z: 0.36 - Math.abs(x) * 0.25 })))); break;
    case 'pauldrons': for (const side of [-1, 1]) put(side < 0 ? 'upperarmr' : 'upperarml', part(new THREE.SphereGeometry(0.235, 8, 5, 0, Math.PI * 2, 0, Math.PI * 0.55), metal, { y: 0.07, rx: Math.PI }), part(new THREE.TorusGeometry(0.225, 0.035, 4, 10), cloth, { y: 0.1, rx: Math.PI / 2 })); break;
    case 'tabard': for (const side of caped ? [1] : [1, -1]) put('hips', box(0.3, 0.32, 0.04, cloth, { y: 0.02, z: side * 0.4, rx: -side * 0.12 }), box(0.3, 0.05, 0.05, trim, { y: -0.13, z: side * 0.42, rx: -side * 0.12 })); break;
  }
}
