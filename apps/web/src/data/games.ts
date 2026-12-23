interface Game {
  id: string;
  name: string;
  /** Of its gem in the map. */
  color: string;
  /** What is different when playing online. */
  online?: string[];
}

/** In the order of the saga. */
export const games: Game[] = [
  { id: "a55c9cc9c21e4fc683c8c6857f3d0c75", name: "The Forest Temple", color: "#35c91c" },
  { id: "383ad09b92c7446b9113cccc29630517", name: "The Light Temple", color: "#ffb300" },
  { id: "f3a6e1ac0a77412289cbac47658b2b68", name: "The Ice Temple", color: "#8fd8ff" },
  { id: "3790681b69584409b7f681a8e400102d", name: "The Crystal Temple", color: "#a445ff" },
  { id: "03f124074b0049f89fdace0cacf8ead5", name: "Elements", color: "#ff7a1a" },
  {
    id: "56da8a54fe204845b34ccff750d4a60b",
    name: "Fairy Tales",
    color: "#ff5fc0",
    online: [
      "Both of you can drag the fairies with the mouse.",
      "If you both want the same fairy, the last one to grab it has it.",
    ],
  },
  {
    id: "d4a3629101574bc39bd8f9d1888ca58e",
    name: "And Friends",
    color: "#e8321f",
    online: [
      "Both of you can move the friends: G, J and Y to move, the space bar to choose one.",
      "Each friend obeys one player at a time.",
      "Nobody can be revived: when someone dies, the level starts again.",
    ],
  },
];

export const address = ({ id }: Game) => `https://html5.gamedistribution.com/${id}/`;
