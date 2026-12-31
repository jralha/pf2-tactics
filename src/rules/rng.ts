const MASK = (1n << 64n) - 1n;
const GOLDEN = 0x9e3779b97f4a7c15n;
const MULTIPLIER = 6364136223846793005n;

function splitMix64(value: bigint): bigint {
  let z = (value + GOLDEN) & MASK;
  z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK;
  z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & MASK;
  return z ^ (z >> 31n);
}

/** PCG32 (XSH-RR). The sequence is fixed by the algorithm, so seeds replay on every machine. */
export class Rng {
  private state = 0n;
  private readonly increment: bigint;
  /** Values drawn so far. */
  draws = 0;

  private constructor(state: bigint, sequence: bigint) {
    this.increment = ((sequence << 1n) | 1n) & MASK;
    this.step();
    this.state = (this.state + state) & MASK;
    this.step();
  }

  /** The combat dice for one seed and party level. */
  static forBattle(seed: bigint, level: number): Rng {
    return new Rng(splitMix64((seed + GOLDEN * BigInt(level)) & MASK), splitMix64(GOLDEN));
  }

  /** Rolls for laying out a battlefield, apart from the combat dice. */
  static forBattlefield(seed: bigint, kind: number): Rng {
    return new Rng(splitMix64((seed ^ GOLDEN) & MASK), splitMix64(BigInt(kind) + 1n));
  }

  private step(): number {
    const old = this.state;
    this.state = (old * MULTIPLIER + this.increment) & MASK;
    const shifted = Number((((old >> 18n) ^ old) >> 27n) & 0xffffffffn);
    const rot = Number(old >> 59n);
    return ((shifted >>> rot) | (shifted << (-rot & 31))) >>> 0;
  }

  /** The next 32-bit value. */
  next(): number {
    this.draws++;
    return this.step();
  }

  /** Sum of `count` dice, without modulo bias. */
  roll(sides: number, count = 1): number {
    const reject = (2 ** 32 - sides) % sides;
    let sum = 0;
    for (; count > 0; count--) {
      let value: number;
      do value = this.next(); while (value < reject);
      sum += (value % sides) + 1;
    }
    return sum;
  }
}
