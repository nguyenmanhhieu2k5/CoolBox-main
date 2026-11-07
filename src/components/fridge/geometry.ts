/**
 * Fridge geometry in a 280 x 440 design space. Everything is derived from the
 * reference render: a tall, softly rounded cabinet (door ~0.54 wide:tall), a
 * vertical handle at the left of the door, a small display at its upper right,
 * a narrow right side face in 3/4 perspective and two low feet.
 *
 * The camera sits slightly left of the fridge at about mid-height, so the right
 * side converges: its top edge slopes down and its bottom edge slopes up.
 */
export const VB_W = 280;
export const VB_H = 440;

export const BODY = { x: 18, y: 18, w: 214, h: 388, r: 30 };

/** The door sits 4 units inside the body so there is a visible seam all around. */
export const DOOR = { x: 22, y: 22, w: 206, h: 380, r: 26 };

/** Door hinge is the right edge (handle is on the left, side face is on the right). */
export const HINGE_X = DOOR.x + DOOR.w;

export const SIDE = {
  frontX: BODY.x + BODY.w,
  backX: BODY.x + BODY.w + 38,
};

export const CAVITY = { x: 30, y: 30, w: 190, h: 364, r: 16 };
export const BACK_WALL = { x: 58, y: 62, w: 134, h: 300 };

export const HANDLE = { x: 19, y: 68, w: 11, h: 134 };
export const DISPLAY = { x: 126, y: 60, w: 54, h: 102, r: 9 };

export const DOOR_THICKNESS = 15;

/** Door travel. Splash opens to 90°; Home swings wide (see Motion.physics). */
export const DOOR_MAX_ANGLE = 112;
/** Past this angle the inside of the door faces the camera. */
export const DOOR_FLIP_ANGLE = 90;

/**
 * Perspective distance (design units). Flatter than a "dramatic" lens on purpose: the door's free
 * edge only grows ~20% at full swing, so the open door stays inside the stage on a phone.
 */
export const PERSPECTIVE = 3.8 * VB_W;

/**
 * Where the open door actually is, in design units relative to the hinge.
 *
 * The camera looks straight down the hinge axis, so the swing is symmetric: a door opened to
 * 110° looks exactly like one opened to 70° mirrored about the hinge. That lets the renderer
 * never rotate a view past 90° (Android decomposes the transform into rotationY + cameraDistance
 * and is unreliable beyond that), and instead mirror a plane that is rotated by `phi <= 90`.
 *
 *   mirror  door is past perpendicular: its inner liner faces the viewer
 *   phi     rotation applied to the plane (-small .. 90)
 *   k       perspective scale of the free edge (>1: nearer the lens)
 *   edge    x of the visible face's free edge relative to the hinge (negative = left of it)
 */
export function doorSwing(angleDeg: number) {
  'worklet';
  const mirror = angleDeg > DOOR_FLIP_ANGLE;
  const phi = mirror ? 180 - angleDeg : angleDeg;
  const r = (phi * Math.PI) / 180;
  const sin = Math.sin(r);
  const cos = Math.cos(r);
  const k = PERSPECTIVE / (PERSPECTIVE - DOOR.w * sin);
  const shift = mirror ? -DOOR_THICKNESS * sin : 0;
  const edge = (mirror ? 1 : -1) * DOOR.w * cos * k + shift;
  return { mirror, phi, sin, k, shift, edge };
}

/**
 * Design-space room the swinging door needs outside the VB_W x VB_H box (units), worked out from
 * the widest swing so layout can reserve it and nothing is ever clipped or overlaps other UI.
 */
const WIDE = doorSwing(DOOR_MAX_ANGLE);
const NEAREST = doorSwing(DOOR_FLIP_ANGLE);
export const SWING_PAD = {
  /** extra height above AND below the cabinet at the door's nearest point */
  y: Math.ceil((DOOR.h * (NEAREST.k - 1)) / 2 - DOOR.y) + 2,
  /** how far the open door pokes out past the right edge of the box */
  right: Math.max(0, Math.ceil(HINGE_X + WIDE.edge - VB_W)) + 2,
};
