/**
 * The kinds of particle a session can fly, and which one the calendar picks.
 * The light theme is a day and flies day kinds; the dark theme is a night and
 * flies night kinds, snow there falling on a dark-blue night sky. Each theme
 * has its own choice: a kind, or 'season' for the calendar's.
 */

export type ParticleFamily = 'day' | 'night';

export const PARTICLE_KIND_IDS = [
    'petals',
    'snow',
    'rain',
    'leaves',
    'dandelion',
    'bubbles',
    'embers',
    'fireflies',
    'meteors',
    'lights',
    'lanterns',
    'aurora',
    'waves',
] as const;

export type ParticleKindId = (typeof PARTICLE_KIND_IDS)[number];
export type ParticleChoice = ParticleKindId | 'season';

export interface ParticleKind {
    id: ParticleKindId;
    /** English, through t(). */
    name: string;
    families: readonly ParticleFamily[];
    /** It falls on a sky of its own (particle-sky.ts): the night sky on the
     *  dark theme, a winter sky on the light. */
    nightSky?: boolean;
    /** The level control's icon (24 viewBox): `.f` paths fill when lit,
     *  `.f2` in a second colour. */
    icon: string;
    /** A lit level's colour on the light theme and on the dark. */
    lit: readonly [string, string];
    /** Particles per emberCount. 0 for one with no particles of its own. */
    density: number;
    /** What each level up multiplies its count by, where emberCount's 3x is
     *  too steep. */
    step?: number;
    /** How long its burst takes to mostly clear, ms: two can fly at once. */
    burstMs: number;
}

const FLAME =
    '<path class="f" d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>';

const SNOWFLAKE_ICON = ((): string => {
    let d = 'M12 2v20M3.34 7l17.32 10M3.34 17l17.32-10';
    for (let k = 0; k < 6; k++) {
        const a = ((k * 60 - 90) * Math.PI) / 180;
        const vx = 12 + 6 * Math.cos(a);
        const vy = 12 + 6 * Math.sin(a);
        const end = (s: number): string =>
            [vx + 3.4 * Math.cos(a + s), vy + 3.4 * Math.sin(a + s)].map((n) => n.toFixed(2)).join(' ');
        d += `M${end(Math.PI / 4)}L${vx.toFixed(2)} ${vy.toFixed(2)}L${end(-Math.PI / 4)}`;
    }
    return `<path d="${d}"/>`;
})();

export const SEASON_ICON = '<path d="M21 12a9 9 0 1 1-2.64-6.36L21 8"/><path d="M21 3v5h-5"/>';

export const PARTICLE_KINDS: readonly ParticleKind[] = [
    {
        id: 'petals',
        name: 'Petals',
        families: ['day'],
        icon: '<path class="f" d="M7.4 18.2Q12.7 9.1 21.6 14.6Q16.3 23.7 7.4 18.2Z"/><path class="f f2" d="M5.3 15.6Q3.2 4.6 14.3 2.8Q16.4 13.8 5.3 15.6Z"/>',
        lit: ['#e71f75', '#e71f75'],
        density: 1,
        burstMs: 4000,
    },
    {
        id: 'snow',
        name: 'Snow',
        families: ['day', 'night'],
        nightSky: true,
        icon: SNOWFLAKE_ICON,
        lit: ['#1a689f', '#dfe9f2'],
        density: 5,
        step: 2.3,
        burstMs: 5000,
    },
    {
        id: 'rain',
        name: 'Rain',
        families: ['day'],
        icon: '<path class="f" d="M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5C6 11.1 5 13 5 15a7 7 0 0 0 7 7z"/>',
        lit: ['#2c6c9e', '#9fbfd8'],
        // Drawn on a canvas of its own (particle-rain.ts).
        density: 0,
        burstMs: 6000,
    },
    {
        id: 'leaves',
        name: 'Leaves',
        families: ['day'],
        icon: '<path class="f" d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z"/><path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12"/>',
        lit: ['#d4652b', '#e07a22'],
        density: 0.7,
        burstMs: 6000,
    },
    {
        id: 'dandelion',
        name: 'Dandelion seeds',
        families: ['day'],
        icon: '<path d="M12 21.5V11M12 11 5 5.5M12 11 7.5 3.5M12 11V2.5M12 11l4.5-7.5M12 11l7-5.5M12 11 3.5 8.5M12 11l8.5-2.5"/>',
        lit: ['#96700f', '#e8dcc0'],
        density: 0.6,
        burstMs: 12000,
    },
    {
        id: 'bubbles',
        name: 'Bubbles',
        families: ['day'],
        icon: '<circle class="f" fill-opacity=".3" cx="9.5" cy="14.5" r="7"/><circle class="f" fill-opacity=".3" cx="17" cy="8" r="4.5"/><circle class="f" fill-opacity=".3" cx="19.5" cy="18.5" r="2.2"/><path d="M5.8 13.2a3.9 3.9 0 0 1 2.4-2.5"/>',
        lit: ['#8a6ee0', '#bba8f0'],
        density: 2.5,
        step: 2.3,
        burstMs: 12000,
    },
    {
        id: 'embers',
        name: 'Embers',
        families: ['night'],
        icon: FLAME,
        lit: ['#e08a00', '#e0a038'],
        density: 1,
        burstMs: 3500,
    },
    {
        id: 'fireflies',
        name: 'Fireflies',
        families: ['night'],
        icon: '<circle class="f" cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="8.8" stroke-dasharray="1.6 3.4"/>',
        lit: ['#7a9a10', '#d0ef5a'],
        density: 0.5,
        burstMs: 3500,
    },
    {
        id: 'meteors',
        name: 'Meteors',
        families: ['night'],
        icon: '<circle class="f" cx="7" cy="17" r="3.2"/><path d="M9.6 14.4 20.5 3.5M10.8 18.3 17 12M5.7 13.2 12 7"/>',
        lit: ['#9a8a40', '#f0e2b0'],
        density: 0,
        burstMs: 5000,
    },
    {
        id: 'lights',
        name: 'String lights',
        families: ['night'],
        icon: '<path d="M10 2.5h4v4h-4z"/><path class="f" d="M12 6.5c3.6 0 5.6 3.2 5.6 6.8S15 21.5 12 21.5s-5.6-4.6-5.6-8.2S8.4 6.5 12 6.5z"/>',
        lit: ['#e71f75', '#ffb020'],
        density: 0,
        burstMs: 5000,
    },
    {
        id: 'lanterns',
        name: 'Sky lanterns',
        families: ['night'],
        icon: '<path class="f" d="M5.5 3.5h13l-1.7 14.2a2 2 0 0 1-2 1.8H9.2a2 2 0 0 1-2-1.8Z"/><path d="M10 22.5h4"/>',
        lit: ['#d9512c', '#f59a3c'],
        density: 0.6,
        burstMs: 12000,
    },
    {
        id: 'aurora',
        name: 'Aurora',
        families: ['night'],
        icon: '<path class="f" d="M2 17.8C2.4 17.8 3.5 17.8 4.5 17.7C5.5 17.6 6.8 17.4 8 17C9.2 16.6 10.3 15.8 11.5 15.4C12.7 15.1 13.8 14.7 15 14.9C16.2 15.1 17.3 15.8 18.5 16.4C19.7 17 21.4 18.2 22 18.6C21.4 18.6 19.7 18.5 18.5 18.4C17.3 18.2 16.2 17.7 15 17.7C13.8 17.7 12.7 18.1 11.5 18.4C10.3 18.7 9.2 19.4 8 19.6C6.8 19.8 5.5 19.7 4.5 19.4C3.5 19.1 2.4 18.1 2 17.8Z"/><path d="M5 17.7v-6M8.5 16.8v-9.5M12 15.2v-6.5M15.5 15v-10M19 16.7v-5.5"/>',
        lit: ['#1f9a5c', '#5fd39a'],
        // The sky's (particle-aurora.ts).
        density: 0,
        burstMs: 8000,
    },
    {
        id: 'waves',
        name: 'Ocean',
        families: ['night'],
        icon: '<path class="f" d="M2 19C5.5 18.6 6.6 15.6 8 12.2C9.6 8.2 12.4 5.5 16.2 5.5C19.3 5.5 21.4 7.6 21.4 10C21.4 11.9 20 13.2 18.4 13.2C17 13.2 16 12.2 16 11C13.6 12.2 13.4 17.6 22 19Z"/>',
        lit: ['#1f7fae', '#58c4ea'],
        // The sea's (particle-waves.ts).
        density: 0,
        burstMs: 11000,
    },
];

export function particleKind(id: ParticleKindId): ParticleKind {
    return PARTICLE_KINDS.find((k) => k.id === id)!;
}

/** The kinds a theme offers, in the picker's order: its own, then the ones it
 *  borrows (snow on the night sky). */
export function kindsFor(family: ParticleFamily): ParticleKind[] {
    const own = PARTICLE_KINDS.filter((k) => k.families.includes(family));
    return [...own.filter((k) => !k.nightSky || family === 'day'), ...own.filter((k) => k.nightSky && family === 'night')];
}

/** A stored choice, or 'season' for one that isn't a kind of that theme. */
export function parseChoice(raw: unknown, family: ParticleFamily): ParticleChoice {
    const kind = PARTICLE_KINDS.find((k) => k.id === raw);
    return kind && kind.families.includes(family) ? kind.id : 'season';
}

/** Time zones south of the equator, where the seasons are the other way round. */
const SOUTH =
    /^(Australia|Antarctica)\/|^Pacific\/(Auckland|Chatham|Fiji|Tongatapu|Noumea)|^America\/(Argentina|Santiago|Sao_Paulo|Montevideo|Asuncion|La_Paz|Lima)|^Africa\/(Johannesburg|Maputo|Harare|Windhoek|Gaborone|Lusaka|Maseru|Mbabane)|^Indian\/(Mauritius|Reunion)/;

/** Lunar New Year's day, [month (0-based), day]; the lanterns fly from it to
 *  the Lantern Festival 15 days on. */
const LUNAR_NEW_YEAR: Readonly<Record<number, readonly [number, number]>> = {
    2026: [1, 17],
    2027: [1, 6],
    2028: [0, 26],
    2029: [1, 13],
    2030: [1, 3],
};

/** The meteor showers' peaks, by the night they are seen: [month (0-based),
 *  first day, last]. */
const SHOWERS: readonly (readonly [number, number, number])[] = [
    [3, 21, 23], // Lyrids
    [4, 5, 6], // Eta Aquariids
    [7, 11, 13], // Perseids
    [9, 20, 22], // Orionids
    [10, 16, 18], // Leonids
    [11, 13, 15], // Geminids
];
/** Hardly seen from the south. */
const QUADRANTIDS = [0, 3, 4] as const;

/** The kind the calendar picks for a theme on `date`, in `timeZone` (an IANA
 *  name, for the hemisphere). */
export function seasonalKind(family: ParticleFamily, date: Date, timeZone = ''): ParticleKindId {
    const m = date.getMonth();
    const day = date.getDate();
    const south = SOUTH.test(timeZone);
    const sm = south ? (m + 6) % 12 : m;
    if (family === 'day') {
        if (sm === 11 || sm <= 1) return 'snow';
        if (sm <= 4) return 'petals';
        if (sm <= 7) return 'dandelion';
        return 'leaves';
    }
    const falling = ([month, from, to]: readonly [number, number, number]): boolean => m === month && day >= from && day <= to;
    if (SHOWERS.some(falling) || (!south && falling(QUADRANTIDS))) return 'meteors';
    // The asteroid Apophis goes by, in plain sight.
    if (date.getFullYear() === 2029 && m === 3 && day === 13) return 'meteors';
    const ny = LUNAR_NEW_YEAR[date.getFullYear()];
    if (ny) {
        const since = (date.getTime() - new Date(date.getFullYear(), ny[0], ny[1]).getTime()) / 864e5;
        if (since >= 0 && since < 16) return 'lanterns';
    }
    // The equinox months, when aurora is most active: by the calendar, north
    // and south alike.
    if (m === 2 || m === 8) return 'aurora';
    if (m === 11) return 'lights';
    // Fireflies peak early in the summer, and the sea glows late in it.
    if (sm === 5 || (sm === 6 && day <= 15)) return 'fireflies';
    if (sm === 6 || sm === 7) return 'waves';
    return 'embers';
}

export function localTimeZone(): string {
    try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    } catch {
        return '';
    }
}

/** The kind a choice comes to today. */
export function resolveChoice(choice: ParticleChoice, family: ParticleFamily, date = new Date()): ParticleKindId {
    return choice === 'season' ? seasonalKind(family, date, localTimeZone()) : choice;
}
