/**
 * The campfire's sparks (campfire.ts), on a 2D canvas over it: thrown up by
 * the flames, drifting on the air that rises off them, cooling from white-hot
 * to a deep red as they go.
 */

const R = Math.random;
const rr = (a: number, b: number): number => a + R() * (b - a);
const TAU = Math.PI * 2;

/** The canvas, px each way of the fire's middle. */
const SIDE_PX = 300;
const ABOVE_PX = 620;
const BELOW_PX = 160;
/** How long a streak is: the way a spark went over this long, s, up to TAIL_PX. */
const EXPOSURE_S = 0.03;
const TAIL_PX = 20;
const HALO_PX = 7;
/** Cooled 0 to 1, and the colour there. */
const COLOURS: readonly (readonly [number, number, number, number])[] = [
    [0, 255, 246, 220],
    [0.25, 255, 206, 112],
    [0.65, 255, 128, 38],
    [1, 190, 52, 12],
];

interface Spark {
    x: number;
    y: number;
    vx: number;
    vy: number;
    age: number;
    life: number;
    size: number;
    bright: number;
    /** How fast it takes on the air's speed, 1/s, and how fast that air rises, px/s. */
    drag: number;
    lift: number;
    wob: number;
    wobRate: number;
    jit: number;
}

export interface SparkAir {
    /** A second, thrown by the fire itself. */
    rate: number;
    /** The world's up, radians from the screen's. */
    up: number;
    /** Sideways air, px/s. */
    wind: number;
    /** Where one comes from, px from the fire's middle; null for nowhere now. */
    from(): [number, number] | null;
    scale: number;
}

export interface FireSparks {
    step(dt: number, air: SparkAir): void;
    draw(): void;
    /** Throw this many over about a second. */
    shower(count: number): void;
}

export function createFireSparks(host: HTMLElement): FireSparks {
    const canvas = document.createElement('canvas');
    canvas.className = 'campfire-sparks';
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = 2 * SIDE_PX * dpr;
    canvas.height = (ABOVE_PX + BELOW_PX) * dpr;
    canvas.style.cssText = `left:${-SIDE_PX}px;top:${-ABOVE_PX}px;width:${2 * SIDE_PX}px;height:${ABOVE_PX + BELOW_PX}px`;
    host.append(canvas);
    const ctx = canvas.getContext('2d')!;
    const halo = document.createElement('canvas');
    halo.width = halo.height = 32;
    const hctx = halo.getContext('2d')!;
    const grad = hctx.createRadialGradient(16, 16, 0, 16, 16, 16);
    grad.addColorStop(0, 'rgba(255,200,120,0.9)');
    grad.addColorStop(0.3, 'rgba(255,150,55,0.4)');
    grad.addColorStop(1, 'rgba(255,90,20,0)');
    hctx.fillStyle = grad;
    hctx.fillRect(0, 0, 32, 32);

    const sparks: Spark[] = [];
    let due = 0;
    let showering = 0;
    let drawn = false;

    function throwOne(air: SparkAir, hard: boolean): void {
        const at = air.from();
        if (!at) return;
        const a = air.up + rr(-0.4, 0.4);
        const speed = rr(90, 230) * air.scale * (hard ? 1.45 : 1);
        sparks.push({
            x: at[0],
            y: at[1],
            vx: Math.sin(a) * speed,
            vy: -Math.cos(a) * speed,
            age: 0,
            life: rr(0.9, 2.4) * (hard ? 1.25 : 1),
            size: rr(1, 1.9),
            bright: rr(0.6, 1),
            drag: rr(1.4, 2.8),
            lift: rr(55, 120) * air.scale,
            wob: R() * TAU,
            wobRate: rr(5, 14),
            jit: rr(90, 260),
        });
    }

    return {
        step(dt, air) {
            // A pop throws a few at once.
            due += air.rate * dt * 0.6;
            while (due >= 1) {
                due -= 1;
                const n = R() < 0.18 ? 4 : R() < 0.4 ? 2 : 1;
                for (let i = 0; i < n; i++) throwOne(air, false);
            }
            if (showering > 0) {
                const n = Math.min(showering, Math.max(1, Math.round(60 * dt)));
                showering -= n;
                for (let i = 0; i < n; i++) throwOne(air, true);
            }
            const ux = Math.sin(air.up);
            const uy = -Math.cos(air.up);
            for (let i = sparks.length - 1; i >= 0; i--) {
                const s = sparks[i]!;
                s.age += dt;
                if (s.age >= s.life || Math.abs(s.x) > SIDE_PX || s.y < -ABOVE_PX) {
                    sparks[i] = sparks[sparks.length - 1]!;
                    sparks.pop();
                    continue;
                }
                const lift = s.lift * (1 - 0.55 * (s.age / s.life));
                const d = 1 - Math.exp(-s.drag * dt);
                s.vx += (ux * lift + air.wind - s.vx) * d;
                s.vy += (uy * lift - s.vy) * d;
                s.wob += s.wobRate * dt;
                s.vx += Math.cos(s.wob) * s.jit * dt;
                s.x += s.vx * dt;
                s.y += s.vy * dt;
            }
        },
        draw() {
            if (!sparks.length && !drawn) return;
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            drawn = sparks.length > 0;
            ctx.globalCompositeOperation = 'lighter';
            ctx.lineCap = 'round';
            for (const s of sparks) {
                const f = s.age / s.life;
                const o = Math.min(1, s.age / 0.08) * (f < 0.4 ? 1 : (1 - f) / 0.6) * s.bright;
                let j = 1;
                while (j < COLOURS.length - 1 && COLOURS[j]![0] < f) j++;
                const c0 = COLOURS[j - 1]!;
                const c1 = COLOURS[j]!;
                const u = (f - c0[0]) / (c1[0] - c0[0]);
                const mix = (k: 1 | 2 | 3): number => Math.round(c0[k] + (c1[k] - c0[k]) * u);
                const speed = Math.hypot(s.vx, s.vy) || 1;
                const len = Math.min(TAIL_PX, speed * EXPOSURE_S);
                const tx = s.x - (s.vx / speed) * len;
                const ty = s.y - (s.vy / speed) * len;
                ctx.setTransform(dpr, 0, 0, dpr, SIDE_PX * dpr, ABOVE_PX * dpr);
                ctx.globalAlpha = o * 0.7;
                ctx.drawImage(halo, s.x - HALO_PX, s.y - HALO_PX, 2 * HALO_PX, 2 * HALO_PX);
                ctx.globalAlpha = 1;
                ctx.beginPath();
                ctx.moveTo(tx, ty);
                ctx.lineTo(s.x, s.y);
                ctx.lineWidth = s.size * (1 - 0.45 * f);
                ctx.strokeStyle = `rgba(${mix(1)},${mix(2)},${mix(3)},${o.toFixed(3)})`;
                ctx.stroke();
            }
        },
        shower(count) {
            showering += count;
        },
    };
}
