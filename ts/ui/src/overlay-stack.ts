/**
 * The open overlays a dismiss gesture closes, in the order they opened: what
 * Android's back button closes before it navigates (android-back.ts).
 *
 * Every modal a tap on its backdrop dismisses is here through onBackdropClick
 * (modal-backdrop.ts), which therefore has to be called as the modal opens: a
 * modal kept in the page between openings (the pickers, the About box) calls
 * it on each opening and its remover on close. An overlay closed some other
 * way calls trackOverlay as it opens. One that must stay up (the age and
 * update screens, "Saving…") never registers.
 *
 * An entry goes when its remover runs, when back dismisses it, or once its
 * element has left the page, so an overlay that steps aside by detaching
 * itself registers again as it comes back. One that is hidden in place is
 * passed over until it shows again.
 */

interface Entry {
    el: EventTarget;
    dismiss: () => void;
}

const open: Entry[] = [];

function attached(el: EventTarget): boolean {
    return (el as Partial<Element>).isConnected === true;
}

/** In the page and laid out: `display: none` (`.hidden`) on it or an
 *  ancestor leaves no client rects. */
function onScreen(el: EventTarget): boolean {
    return attached(el) && ((el as Partial<Element>).getClientRects?.().length ?? 0) > 0;
}

function forgetDetached(): void {
    for (let i = open.length - 1; i >= 0; i--) {
        if (!attached(open[i]!.el)) open.splice(i, 1);
    }
}

/**
 * `el` has just opened, above everything registered before it; `dismiss`
 * closes it the way its own close control would. Registering an element again
 * moves it to the top. The remover drops this registration only.
 */
export function trackOverlay(el: EventTarget, dismiss: () => void): () => void {
    // Before the push: the new element may not be in the page yet.
    forgetDetached();
    const existing = open.findIndex((entry) => entry.el === el);
    if (existing >= 0) open.splice(existing, 1);
    const entry: Entry = { el, dismiss };
    open.push(entry);
    return () => {
        const i = open.indexOf(entry);
        if (i >= 0) open.splice(i, 1);
    };
}

/** Dismiss the most recently opened overlay still on screen. False when
 *  there is none, and the press is the page's to handle. */
export function dismissTopOverlay(): boolean {
    forgetDetached();
    for (let i = open.length - 1; i >= 0; i--) {
        const entry = open[i]!;
        if (!onScreen(entry.el)) continue;
        open.splice(i, 1);
        entry.dismiss();
        return true;
    }
    return false;
}
