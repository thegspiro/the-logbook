/**
 * The toast id every load of one shift's panel reports a failure under.
 *
 * The shift panel and its calls section load the same shift side by side, and
 * a shift the member may not view refuses both with the same 403. Under one id
 * react-hot-toast shows that refusal once instead of stacking a copy per load.
 */
export const shiftLoadToastId = (shiftId: string): string => `shift-load:${shiftId}`;
