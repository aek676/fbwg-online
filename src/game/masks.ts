interface Mask {
  worldTransform: object | null; // null once destroyed
}

export interface MaskManager {
  pushMask(mask: Mask, session: { context: { save(): void } }): void;
}

/**
 * Without WebGL, the games draw on a 2D canvas. After water freezes or melts, they still
 * use a mask that they have destroyed: WebGL ignores it, but the canvas fails and the game stops.
 */
export function ignoreDestroyedMasks(manager: MaskManager) {
  const { pushMask } = manager;
  manager.pushMask = function (mask, session) {
    if (mask.worldTransform) pushMask.call(this, mask, session);
    else session.context.save(); // the game restores it after drawing
  };
}
