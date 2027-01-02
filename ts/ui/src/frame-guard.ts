/**
 * Whether a device can keep up with an effect that draws every frame, going by
 * the time between its frames. When many of them come late for a few seconds,
 * the lighter version is tried; it stays only if the frames then come quicker.
 * If they don't, the effect wasn't what held them up (a phone saving power
 * gives every page 30 a second), so it gets its full look back for good.
 */

/** A frame this long after the last one is late, ms. */
const LATE_MS = 24;
/** A longer gap is a page that was put away, ms. */
const AWAY_MS = 250;
/** How many frames are judged at once, and how many go by after a change first. */
const JUDGED = 60;
const SETTLING = 60;
/** A lot is slow with more than this share of it late: under about 46 a second. */
const TOO_MANY = 0.3;
/** This many slow lots in a row are no passing hiccup. */
const SLOW_RUNS = 4;
/** The lighter version stays if it takes less than this share of the time. */
const WORTH_IT = 0.85;

export interface FrameGuard {
    /** Each frame, with the time since the last one, ms. True: draw less. */
    frame(gap: number): boolean;
}

export function createFrameGuard(light = false): FrameGuard {
    let trying = false;
    let done = light;
    let slowRuns = 0;
    let before = 0;
    let skip = SETTLING;
    let frames = 0;
    let late = 0;
    let sum = 0;
    return {
        frame(gap) {
            if (done || !(gap > 0) || gap > AWAY_MS) return light;
            if (skip > 0) {
                skip--;
                return light;
            }
            frames++;
            sum += gap;
            if (gap > LATE_MS) late++;
            if (frames < JUDGED) return light;
            const mean = sum / frames;
            const slow = late > frames * TOO_MANY;
            frames = late = sum = 0;
            if (trying) {
                light = mean < before * WORTH_IT;
                done = true;
            } else if (!slow) {
                slowRuns = 0;
            } else if (++slowRuns === SLOW_RUNS) {
                before = mean;
                light = trying = true;
                skip = SETTLING;
            }
            return light;
        },
    };
}
