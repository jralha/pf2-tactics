/** What fingers on the board can do. Places are in page pixels. */
export interface TouchActions {
  /** A finger lands. Return true when it picks something up, so that its drag carries that instead of moving the camera. */
  press: (x: number, y: number) => boolean;
  /** The finger that picked something up moves, lifts, or is joined by another one. */
  carry: (x: number, y: number) => void;
  release: (x: number, y: number) => void;
  abandon: () => void;
  tap: (x: number, y: number) => void;
  hold: (x: number, y: number) => void;
  pan: (dx: number, dy: number) => void;
  /** Two fingers move apart (above 1) or together, around a place. */
  pinch: (factor: number, x: number, y: number) => void;
  /** Two fingers twist: 1 turns the view one quarter, −1 turns it back. */
  twist: (quarters: number) => void;
}

/** How far a finger may slip, in pixels, and still tap or hold. */
const SLIP = 10;
const HOLD_MS = 450;
/** The twist that turns the view, in radians. Less than this happens by accident while pinching. */
const TWIST = 0.6;

interface Finger { x: number; y: number }

/** Reads the fingers on the board as taps, holds, drags, pinches and twists. */
export class Gestures {
  private readonly fingers = new Map<number, Finger>();
  /** What the first finger is doing. It is done once it has held, or a second finger has joined. */
  private state: 'down' | 'carry' | 'drag' | 'done' = 'done';
  private start: Finger = { x: 0, y: 0 };
  private timer: ReturnType<typeof setTimeout> | undefined;
  private twisted = 0;

  constructor(private readonly on: TouchActions) {}

  down(id: number, x: number, y: number): void {
    this.fingers.set(id, { x, y });
    clearTimeout(this.timer);
    if (this.fingers.size > 1) {
      if (this.state === 'carry') this.on.abandon();
      this.state = 'done';
      this.twisted = 0;
      return;
    }
    this.start = { x, y };
    this.state = this.on.press(x, y) ? 'carry' : 'down';
    this.timer = setTimeout(() => {
      if (this.state === 'carry') this.on.abandon();
      this.state = 'done';
      this.on.hold(x, y);
    }, HOLD_MS);
  }

  move(id: number, x: number, y: number): void {
    const finger = this.fingers.get(id);
    if (!finger) return;
    const from = { ...finger }, others = [...this.fingers].filter(([other]) => other !== id);
    Object.assign(finger, { x, y });
    if (others.length > 0) { if (others.length === 1) this.two(from, finger, others[0][1]); return; }
    const slipped = Math.hypot(x - this.start.x, y - this.start.y) > SLIP;
    if (slipped) clearTimeout(this.timer);
    if (this.state === 'down' && slipped) {
      this.state = 'drag';
      this.on.pan(x - this.start.x, y - this.start.y);
    } else if (this.state === 'drag') this.on.pan(x - from.x, y - from.y);
    else if (this.state === 'carry' && slipped) this.on.carry(x, y);
  }

  up(id: number, x: number, y: number): void {
    if (!this.fingers.delete(id) || this.fingers.size > 0) return;
    clearTimeout(this.timer);
    const { state } = this;
    this.state = 'done';
    if (state === 'carry') this.on.release(x, y);
    else if (state === 'down') this.on.tap(x, y);
  }

  /** The browser took the finger away, for example for a system gesture. */
  cancel(id: number): void {
    if (!this.fingers.delete(id)) return;
    clearTimeout(this.timer);
    if (this.state === 'carry') this.on.abandon();
    this.state = 'done';
  }

  /** One of two fingers moved. The place between them moves half as far. */
  private two(from: Finger, to: Finger, other: Finger): void {
    this.on.pan((to.x - from.x) / 2, (to.y - from.y) / 2);
    const before = Math.hypot(from.x - other.x, from.y - other.y), after = Math.hypot(to.x - other.x, to.y - other.y);
    // Fingers that touch each other give no useful direction.
    if (before < 20 || after < 20) return;
    this.on.pinch(after / before, (to.x + other.x) / 2, (to.y + other.y) / 2);
    const turn = Math.atan2(to.y - other.y, to.x - other.x) - Math.atan2(from.y - other.y, from.x - other.x);
    this.twisted += Math.atan2(Math.sin(turn), Math.cos(turn));
    if (Math.abs(this.twisted) > TWIST) { this.on.twist(Math.sign(this.twisted)); this.twisted = (-Math.sign(this.twisted) * TWIST) / 3; }
  }
}

/** Whether the player's last press was with a finger or pen. The page shows touch controls meanwhile. */
export const usingTouch = (): boolean => document.documentElement.classList.contains('touch');
export const isFinger = (event: PointerEvent): boolean => event.pointerType !== 'mouse';

/** Follow whether the player uses touch or a mouse. `onChange` runs when that changes. */
export function watchTouch(onChange: () => void): void {
  const { classList } = document.documentElement;
  classList.toggle('touch', matchMedia('(pointer: coarse)').matches);
  window.addEventListener('pointerdown', event => {
    if (isFinger(event) === usingTouch()) return;
    classList.toggle('touch', isFinger(event));
    onChange();
  }, { capture: true });
}
