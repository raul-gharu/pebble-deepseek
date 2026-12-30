/**
 * Pebble the Penguin — physics tuning constants.
 *
 * Units: world pixels (px) and seconds (s). The simulation runs at a fixed 60 Hz
 * (see FIXED_DT). All values below are the *initial tuning seeds* from the design
 * brief (GAME_DESIGN.md §5.1) with a few delegated additions; they are validated
 * by deterministic tests in tests/unit/physics*.test.ts and by playing the lab.
 *
 * Coordinate convention: x grows right, y grows DOWN (screen space). Gravity is
 * therefore (0, +GRAVITY). Surface chains are oriented; the outward (playable)
 * normal is N = (T.y, -T.x), i.e. 90° counter-clockwise from the tangent on screen.
 */

/** Fixed simulation step: 60 Hz. */
export const FIXED_DT = 1 / 60;
/** Maximum fixed steps processed for one rendered frame (limits catch-up spiral). */
export const MAX_STEPS_PER_FRAME = 5;
/** If the accumulator backlog exceeds this, it is discarded (tab was suspended etc.). */
export const MAX_BACKLOG = 0.25;

/** Player collider: upright circle centred on the torso. Diameter 20 px vs ~30 px visible body. */
export const PLAYER_RADIUS = 10;
/** Visual body anchor: feet are PLAYER_VISUAL_FEET px below the collider centre when upright. */
export const PLAYER_VISUAL_FEET = 14;

/** Gravity: px/s². */
export const GRAVITY = 1100;
/**
 * Gravity is projected onto the active surface tangent while grounded. Scale 1.0
 * keeps slopes physically meaningful; tune together with SLIDE_MAX_SPEED and loop radius.
 */
export const SLOPE_GRAVITY_SCALE = 1.0;

/** Horizontal input cap while rolling (px/s). Input acceleration stops here. */
export const RUN_MAX_SPEED = 360;
/** Speed limit while belly-sliding on the ground (px/s). Earned via slopes/gravity. */
export const SLIDE_MAX_SPEED = 640;
/** Speed limit while rolling on the ground — gravity may earn overspeed up to this (px/s). */
export const ROLL_MAX_SPEED = 420;
/** Resultant cap for a dive *boost* (px/s). A dive never slows an already faster player. */
export const DIVE_RESULTANT_CAP = 600;
/** Hard safety cap for any airborne/grounded velocity (px/s). */
export const SAFETY_MAX_SPEED = 900;
/** Vertical fall speed cap (px/s). */
export const MAX_FALL_SPEED = 900;

/** Ground acceleration while input pushes along current travel (px/s²). */
export const GROUND_ACCEL = 480;
/** Braking/reversal deceleration when input opposes travel (px/s²). */
export const GROUND_BRAKING = 850;
/** Airborne horizontal acceleration toward input direction (px/s²). */
export const AIR_ACCEL = 260;
/** Upward jump impulse (px/s), applied along the outward surface normal. */
export const JUMP_IMPULSE = 390;
/** Early jump release cuts upward speed to at most this value (px/s) for variable jump height. */
export const JUMP_CUT_SPEED = 150;

/** Dive impulse components (px/s): forward in facing direction + downward. */
export const DIVE_IMPULSE_X = 150;
export const DIVE_IMPULSE_Y = 300;

/** Jump buffer window (s): a jump pressed this long before landing still fires. */
export const JUMP_BUFFER_TIME = 0.12;
/** Coyote time (s): jump allowed this long after leaving a surface without jumping. */
export const COYOTE_TIME = 0.1;

/** Minimum speed (px/s) for the slide state; a stationary player can never slide-boost. */
export const SLIDE_MIN_SPEED = 80;

/** Adhesion tolerance (px/s²): how far below zero the track push force may dip before detaching. */
export const ADHESION_TOLERANCE = 60;
/** Junction tangent alignment: minimum dot product to transfer across a chain junction. */
export const JUNCTION_MIN_DOT = 0.5;
/** Landing requires the surface normal to have at least this upward component (-n.y). */
export const LAND_MIN_UP_NORMAL = 0.25;
/** Minimum inward normal speed that counts as a real impact on a surface that curves away. */
export const MIN_LAND_IMPACT = 24;

/** Swimming: normal speed cap (px/s), acceleration (px/s²), entry velocity retention. */
export const SWIM_SPEED = 300;
export const SWIM_ACCEL = 600;
export const SWIM_ENTRY_RETENTION = 0.55;
export const SWIM_EXIT_RETENTION = 0.9;
/** Exponential drag rates (1/s) while swimming with / without directional input. */
export const SWIM_DRAG_MOVING = 1.1;
export const SWIM_DRAG_IDLE = 3.0;
/** Upward launch speed when jumping out near the water surface (px/s). */
export const SWIM_LAUNCH_SPEED = 400;
/** Distance below the water surface within which a jump breaches the surface (px). */
export const SWIM_LAUNCH_DEPTH = 44;
/** Exit/entry hysteresis band (px) and re-entry cooldown (s). */
export const WATER_HYSTERESIS = 6;
export const WATER_REENTRY_COOLDOWN = 0.28;

/** Substepping: maximum distance moved per collision substep (px) — smaller than collider radius. */
export const MAX_SUBSTEP_DISTANCE = 3;
/** Cap on collision resolution iterations per step. */
export const MAX_COLLISION_ITERATIONS = 6;
/** Skin tolerance for contact detection (px). */
export const CONTACT_SKIN = 0.75;
/** Invulnerability after taking damage (seconds of simulation time). */
export const HURT_INVULNERABILITY = 2.0;

/** Per-material traction. Rolling / slide deceleration (px/s²). */
export interface MaterialTraction {
  rolling: number;
  sliding: number;
}
export const MATERIAL_TRACTION: Record<string, MaterialTraction> = {
  snow: { rolling: 170, sliding: 95 },
  ice: { rolling: 55, sliding: 20 },
  rock: { rolling: 300, sliding: 160 },
  crystal: { rolling: 120, sliding: 60 },
  metal: { rolling: 40, sliding: 15 },
};

/** Traction lookup with a snow fallback for unknown material ids. */
export function tractionFor(material: string): MaterialTraction {
  return MATERIAL_TRACTION[material] ?? MATERIAL_TRACTION.snow;
}
