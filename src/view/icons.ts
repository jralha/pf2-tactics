import type { Category } from './describe';

/** Menu icons drawn as 12 by 12 pixels: # is ink, o is gold, . is empty. */
const ICONS: Record<Category | 'End', string> = {
  Attack: `
..........##
.........#o#
........#o#.
.......#o#..
......#o#...
.....#o#....
.#..#o#.....
.##o##......
..###.......
.#####......
###.##......
##..........`,
  Move: `
....#####...
....#ooo#...
....#ooo#...
....#ooo#...
....#ooo#...
....#oooo#..
...##ooooo##
..#oooooooo#
..#oooooooo#
..##########
..###...###.
............`,
  Class: `
.....##.....
.....##.....
....#oo#....
....#oo#....
####oooo####
.#oooooooo#.
..#oooooo#..
...#oooo#...
..#oooooo#..
..#oo##oo#..
.#o##..##o#.
.##......##.`,
  Spells: `
.....#......
....##......
....#o#.....
...#oo#..#..
...#oo#.##..
..#ooo##o#..
.#oooooooo#.
.#oo#oo#oo#.
.#oo##o##o#.
.#oo#..#oo#.
..#oo##oo#..
...######...`,
  Skills: `
............
...######...
..#oooooo#..
.#oo####oo#.
#oo##oo##oo#
#oo#o##o#oo#
#oo#o##o#oo#
#oo##oo##oo#
.#oo####oo#.
..#oooooo#..
...######...
............`,
  End: `
.##########.
..#oooooo#..
..#oooooo#..
...#oooo#...
....#oo#....
.....##.....
.....##.....
....#oo#....
...#.oo.#...
..#.oooo.#..
..#oooooo#..
.##########.`,
};

const images = new Map<string, string>();

/** A pixel icon for a menu button. */
export function icon(name: Category | 'End'): HTMLElement {
  let source = images.get(name);
  if (!source) {
    const canvas = document.createElement('canvas'), context = canvas.getContext('2d')!;
    canvas.width = canvas.height = 12;
    ICONS[name].trim().split('\n').forEach((line, y) => [...line].forEach((c, x) => {
      if (c === '.') return;
      context.fillStyle = c === '#' ? '#33251d' : '#d79a34';
      context.fillRect(x, y, 1, 1);
    }));
    images.set(name, (source = canvas.toDataURL()));
  }
  const image = document.createElement('img');
  Object.assign(image, { src: source, alt: '', className: 'icon', width: 36, height: 36 });
  return image;
}
