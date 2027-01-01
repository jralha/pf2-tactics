import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import models from '../src/data/models.json';
import { DIFFICULTIES, MAX_LEVEL, rostersFor } from '../src/rules/bestiary';
import { resolve } from '../src/rules/character';
import { ARMORS, WEAPONS } from '../src/rules/gear';
import { SUBCLASSES } from '../src/rules/subclasses';
import { CLASS_NAMES } from '../src/rules/types';
import { clipsFor, LOOKS, outfitAt, outfitOf, partsOf, SHIELDS, SUITS } from '../src/view/heroes';
import { BUILD, MODELS } from '../src/view/weapons';

const ASSETS = new URL('../public/assets/', import.meta.url);
interface Gltf { nodes: { name?: string }[]; animations?: { name: string }[] }
const read = (file: string): Gltf => {
  const data = readFileSync(new URL(file, ASSETS));
  return JSON.parse(data.subarray(20, 20 + data.readUInt32LE(12)).toString()) as Gltf;
};
const kit = read('models/heroes.glb'), names = new Set(kit.nodes.map(n => n.name)), clips = new Set(kit.animations!.map(a => a.name));

describe('heroes', () => {
  it('have an outfit at every level, and creatures have none', () => {
    for (let level = 1; level <= MAX_LEVEL; level++) {
      for (const name of CLASS_NAMES) expect(outfitAt(name, level, {})?.className).toBe(name);
      // The window for choosing a battle draws both.
      for (const difficulty of DIFFICULTIES) for (const { enemies } of rostersFor(level, difficulty)) for (const { speciesName } of enemies) expect(outfitAt(speciesName, level, {}), speciesName).toBeUndefined();
    }
  });

  it('are built from parts that exist, in every class, subclass and armor', () => {
    for (const className of CLASS_NAMES) {
      expect(LOOKS[className], className).toBeDefined();
      for (const subclass of SUBCLASSES[className]?.map(s => s.name) ?? ['']) for (const armor of ARMORS) {
        const parts = [...partsOf({ className, subclass, armor: armor.name, weapon: 'Dagger', other: 'Free hand', runes: [] }).wanted.keys()];
        expect(parts.filter(p => !names.has(p)), `${className} in ${armor.name}`).toEqual([]);
      }
    }
  });

  it('look different in every class and every armor', () => {
    const look = (className: string, armor: string) => JSON.stringify([...partsOf({ className, subclass: '', armor, weapon: '', other: '', runes: [] }).wanted]);
    for (const armor of ARMORS) expect(new Set(CLASS_NAMES.map(name => look(name, armor.name))).size).toBe(CLASS_NAMES.length);
    for (const name of CLASS_NAMES) expect(new Set(ARMORS.map(armor => look(name, armor.name))).size).toBe(ARMORS.length);
    expect(Object.keys(SUITS).filter(name => !ARMORS.some(a => a.name === name))).toEqual([]);
  });

  it('show every weapon, and swing it with an animation that exists', () => {
    for (const weapon of Object.values(WEAPONS)) {
      if (!weapon.unarmed) expect(MODELS[weapon.name] ? names.has(`item_${MODELS[weapon.name][0]}`) : weapon.name in BUILD, weapon.name).toBe(true);
      for (const other of ['Free hand', 'Both hands', 'Dagger', 'Steel shield']) for (const className of CLASS_NAMES) for (const subclass of ['', 'Dragon'])
        expect(Object.values(clipsFor({ className, subclass, armor: '', weapon: weapon.name, other, runes: [] })).filter(c => !clips.has(c)), weapon.name).toEqual([]);
    }
    expect([...Object.values(SHIELDS), 'shield_round_color', 'shield_spikes_color', 'spellbook_closed'].filter(name => !names.has(`item_${name}`))).toEqual([]);
  });

  it('take their outfit from the build', () => {
    const { build, sheet } = resolve('Fighter', 8, { feats: [], subclass: 'Sword and shield', weapon: 'Warhammer', armor: 'Hide', weaponRunes: ['Flaming'] });
    expect(outfitOf('Fighter', build, sheet)).toEqual({ className: 'Fighter', subclass: 'Sword and shield', armor: 'Hide', weapon: 'Warhammer', other: 'Steel shield', runes: ['Flaming'] });
  });
});

describe('creatures', () => {
  it('have a model, animations and extras that exist, and no model is left over', () => {
    const used = new Set(['models/heroes.glb']);
    for (const [name, spec] of Object.entries(models.characters) as [string, { file: string; clips: Record<string, string>; wearing?: { file: string; bone: string }[] }][]) {
      used.add(spec.file);
      const file = read(spec.file), own = new Set(file.animations?.map(a => a.name)), bones = new Set(file.nodes.map(n => n.name));
      expect(Object.values(spec.clips).filter(clip => !own.has(clip)), name).toEqual([]);
      for (const { file: extra, bone } of spec.wearing ?? []) { used.add(extra); expect(existsSync(new URL(extra, ASSETS)) && bones.has(bone), `${name}: ${extra}`).toBe(true); }
    }
    expect(readdirSync(new URL('models/', ASSETS)).map(f => `models/${f}`).filter(f => !used.has(f))).toEqual([]);
  });
});
