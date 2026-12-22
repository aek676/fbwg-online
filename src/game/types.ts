// The parts of the game, Phaser 2 and Box2D that we use. They ship no types.

export interface Vec2 {
  x: number;
  y: number;
}

export interface Body {
  m_force: { SetZero(): void };
  GetPosition(): Vec2;
  GetAngle(): number;
  GetLinearVelocity(): Vec2;
  GetType(): number;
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

export interface Character {
  body: { data: Body };
  cursors: { left: Key; right: Key; up: Key };
  data: { diamonds: number; silverDiamond: number };
  dying?: boolean;
  kill(): void;
}

export interface Diamond {
  body: { data: Body };
  data: { char: string };
  grabbed(character: Character): void;
}

/** Levers, boxes, platforms... */
export interface Device {
  body?: { data?: Body };
  options: { type: string };
  state: number;
  // Some devices keep their bodies elsewhere.
  joint?: { GetBodyA(): Body };
  platform?: { body: { data: Body } };
  platform1?: { body: { data: Body } };
  platform2?: { body: { data: Body } };
}

export interface LevelData {
  filename: string;
}

export interface Level {
  game: Game;
  pers1: Character; // Fireboy
  pers2: Character; // Watergirl
  door1: { body: { data: Body } };
  door2: { body: { data: Body } };
  objects: Device[];
  levelData: LevelData;
  ended?: boolean;
  startLevel(): void;
  animateFinish(): void;
  togglePause(): void;
  retry(): void;
  quit(): void;
}

interface Temple {
  levels: LevelData[];
}

export interface Game {
  paused: boolean;
  currentTemple?: Temple;
  menuMusic?: { stop(): void };
  progress?: { get(key: "temples"): Temple[] };
  time: { elapsed: number; fps: number };
  layers: { underGround: { children: Partial<Diamond>[] } };
  physics: { box2d: { paused: boolean; update(): void } };
  input: { keyboard: { addKey(code: number): Key } };
  sound: { setDecodedCallback(files: string[], callback: () => void): void };
  state: {
    current: string;
    fading?: boolean; // changing screen; the next one is not usable yet
    states: { level: Level };
    onStateChange: { add(listener: (current: string) => void): void };
    add(name: string, state: unknown): void;
    fade(name: string, clearWorld: boolean, clearCache: boolean, data: LevelData): void;
  };
}

declare global {
  const box2d: {
    b2Vec2: new (x: number, y: number) => Vec2;
    b2BodyType: { b2_dynamicBody: number };
  };
  const Phaser: {
    GAMES: (Game | null)[];
    Keyboard: Record<"LEFT" | "RIGHT" | "UP" | "A" | "D" | "W", number>;
  };
  const requirejs: (module: string) => unknown;
}
