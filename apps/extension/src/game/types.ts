// The parts of the game, Phaser 2 and Box2D that we use. They ship no types.
import type { MaskManager } from "./masks.ts";

export interface Vec2 {
  x: number;
  y: number;
}

export interface Body {
  m_force: { SetZero(): void };
  parent?: { lastTransport?: number }; // when it last went through a portal
  GetPosition(): Vec2;
  GetAngle(): number;
  GetLinearVelocity(): Vec2;
  GetContactList(): ContactEdge | null;
  SetTransformXYRadians(x: number, y: number, angle: number): void;
  SetLinearVelocity(velocity: Vec2): void;
  SetAngularVelocity(velocity: number): void;
  SetAwake(awake: boolean): void;
}

interface ContactEdge {
  other: Body;
  contact: { IsTouching(): boolean };
  next: ContactEdge | null;
}

export interface Key {
  readonly isDown: boolean;
}

export interface Cursors {
  left: Key;
  right: Key;
  up: Key;
  updateKeys?(): void; // friends read the keyboard with it, once per frame
}

export interface Character {
  body: { data: Body };
  cursors: Cursors;
  data: { diamonds: number; silverDiamond: number };
  dying?: boolean;
  kill(): void;
}

/** Players drag them with the mouse, which pulls the anchor. */
export interface Fairy {
  ball: Body; // what is seen
  elbow: Body;
  anchor: Body;
  dragging?: boolean | "canceled";
  dragTarget: Vec2; // where it flies to
}

export interface Diamond {
  body: { data: Body };
  data: { char: string };
  grabbed(character: Character): void;
}

/** Levers, boxes, platforms... */
export interface Device {
  body?: { data?: Body };
  options: { type: string; properties?: { group?: number } };
  state: number;
  // Some devices keep their bodies elsewhere.
  joint?: { GetBodyA(): Body };
  platform?: { body: { data: Body } };
  platform1?: { body: { data: Body } };
  platform2?: { body: { data: Body } };
}

export interface LevelData {
  filename: string;
  initial?: boolean; // open from the beginning
  played?: boolean;
}

export interface Level {
  game: Game;
  pers1: Character; // Fireboy
  pers2: Character; // Watergirl
  door1: { body: { data: Body } };
  door2: { body: { data: Body } };
  objects: Device[];
  fairies?: Fairy[]; // since the sixth game
  friends?: Character[]; // in the seventh one
  levelData: LevelData;
  ended?: boolean;
  startLevel(): void;
  animateFinish(): void;
  togglePause(): void;
  retry(): void;
  quit(): void;
}

export interface Temple {
  levels: LevelData[];
}

export interface Game {
  paused: boolean;
  gameConfig?: { canRevive?: boolean };
  currentTemple?: Temple;
  menuMusic?: { stop(): void };
  config?: { hybridMenu?: boolean }; // the fifth one has another level menu on computers
  progress?: { get(key: "temples"): Temple[]; setPlayed(level: LevelData): void };
  time: { fps: number };
  layers: { underGround: { children: Partial<Diamond>[] } };
  physics: {
    box2d: { paused: boolean; world: { Step(dt: number, ...iterations: number[]): void } };
  };
  sound: { setDecodedCallback(files: string[], callback: () => void): void };
  state: {
    current: string;
    fading?: boolean; // changing screen; the next one is not usable yet
    overlay?: { kill(): void }; // the black of the last fade
    states: { level: Level; levelMenu?: unknown };
    onStateChange: { add(listener: (current: string) => void): void };
    add(name: string, state: unknown): void;
    fade(name: string, clearWorld: boolean, clearCache: boolean, data: LevelData): void;
  };
}

declare global {
  const box2d: { b2Vec2: new (x: number, y: number) => Vec2 };
  const Phaser: { GAMES: (Game | null)[] };
  const PIXI: { CanvasMaskManager: { prototype: MaskManager } };
  const requirejs: { (module: string): unknown; defined(module: string): boolean };
}
