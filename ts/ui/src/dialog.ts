/**
 * Promise-based in-app confirm / alert dialogs.
 *
 * window.confirm()/alert()/prompt() are unreliable inside the Tauri webview:
 * they can return immediately without showing a dialog, making confirm-gated
 * actions (voice Uninstall, history Delete, Ollama model removal) silently do
 * nothing. These render a themed overlay that behaves the same in browser and
 * desktop shell. Styling in ui/src/style.css (.app-dialog*).
 */

import { t } from './i18n.js';
import { onBackdropClick } from './modal-backdrop.js';
import { trackOverlay } from './overlay-stack.js';

interface ButtonSpec<T> {
    label: string;
    value: T;
    /** The affirmative action: focused on open, triggered by Enter. */
    action?: boolean;
    danger?: boolean;
}

interface DialogExtras<T = unknown> {
    asHtml?: boolean;
    /** Content between the message and the buttons. */
    extra?: HTMLElement | undefined;
    /** Content below the buttons: a caller-built secondary route, subordinate
     *  to the main action by position. Its own controls don't settle the
     *  dialog. */
    footer?: HTMLElement | undefined;
    /** Render a top-right × (like the About modal) that dismisses. For dialogs
     *  whose "no thanks" doesn't earn a place in the button row. */
    closeX?: boolean;
    /** Center the button row instead of the right-aligned default, which reads
     *  better when there's a single action rather than a choice pair. */
    centerButtons?: boolean;
    /** A tap or click anywhere, on the box or off it, dismisses. For a notice
     *  with nothing to choose. */
    dismissOnTap?: boolean;
    /** ChoiceOptions.deliberate. */
    deliberate?: boolean;
    /** A column of full-width rows between the message and the buttons, each
     *  settling the dialog with its value (pickDialog). */
    picks?: ButtonSpec<T>[] | undefined;
}

function showDialog<T>(
    message: string,
    buttons: ButtonSpec<T>[],
    dismissValue: T,
    {
        asHtml = false,
        extra,
        footer,
        closeX = false,
        centerButtons = false,
        dismissOnTap = false,
        deliberate = false,
        picks,
    }: DialogExtras<T> = {}
): Promise<T> {
    return new Promise((resolve) => {
        if (typeof document === 'undefined') {
            resolve(dismissValue);
            return;
        }
        const backdrop = document.createElement('div');
        backdrop.className = 'app-dialog-backdrop';
        const box = document.createElement('div');
        box.className = 'app-dialog';
        box.setAttribute('role', 'dialog');
        box.setAttribute('aria-modal', 'true');

        const msg = document.createElement('p');
        msg.className = 'app-dialog-message';
        // textContent by default so ordinary callers can't inject markup;
        // asHtml is opt-in for OUR OWN static copy (e.g. the clouds
        // explainer's <strong>/<em>), never for user or server strings.
        if (asHtml) msg.innerHTML = message;
        else msg.textContent = message;
        box.appendChild(msg);
        if (extra) box.appendChild(extra);

        const btnRow = document.createElement('div');
        btnRow.className = centerButtons ? 'app-dialog-buttons is-centered' : 'app-dialog-buttons';

        let settled = false;
        const finish = (v: T): void => {
            if (settled) return;
            settled = true;
            document.removeEventListener('keydown', onKey, true);
            backdrop.remove();
            resolve(v);
        };
        // Enter is caught before any button sees it (below), so a focused
        // pick row has to be honoured here or Enter would dismiss instead.
        const pickByRow = new Map<Element, T>();
        const onKey = (e: KeyboardEvent): void => {
            if (e.key === 'Escape') {
                e.preventDefault();
                finish(dismissValue);
            } else if (e.key === 'Enter') {
                if (deliberate) return;
                e.preventDefault();
                const focused = document.activeElement;
                if (focused && pickByRow.has(focused)) {
                    finish(pickByRow.get(focused) as T);
                    return;
                }
                const action = buttons.find((b) => b.action);
                finish(action ? action.value : dismissValue);
            }
        };

        if (picks?.length) {
            const list = document.createElement('div');
            list.className = 'app-dialog-picks';
            for (const p of picks) {
                const row = document.createElement('button');
                row.type = 'button';
                row.className = 'app-dialog-pick';
                const text = document.createElement('span');
                text.className = 'app-dialog-pick-text';
                text.textContent = p.label;
                row.appendChild(text);
                row.addEventListener('click', () => finish(p.value));
                pickByRow.set(row, p.value);
                list.appendChild(row);
            }
            box.appendChild(list);
        }

        if (closeX) {
            box.classList.add('has-close');
            const x = document.createElement('button');
            x.type = 'button';
            // Same face as the About / voice modal close.
            x.className = 'app-dialog-close voice-modal-close';
            x.innerHTML = '&times;';
            x.setAttribute('aria-label', t('Close'));
            x.addEventListener('click', () => finish(dismissValue));
            box.prepend(x);
        }

        let actionBtn: HTMLButtonElement | null = null;
        for (const b of buttons) {
            const el = document.createElement('button');
            el.type = 'button';
            // html mode covers the labels too. Same trust rule as the message.
            if (asHtml) el.innerHTML = b.label;
            else el.textContent = b.label;
            // btn-primary (not btn-begin): the CTA's big padding/radius read
            // mismatched next to its sibling. Full-size .btn padding, not
            // btn-small - dialog buttons are the focal point of their surface.
            el.className = `btn ${b.danger ? 'btn-danger' : b.action ? 'btn-primary' : 'btn-secondary'}`;
            el.addEventListener('click', () => finish(b.value));
            if (b.action) actionBtn = el;
            btnRow.appendChild(el);
        }
        box.appendChild(btnRow);
        if (footer) box.appendChild(footer);
        backdrop.appendChild(box);
        if (dismissOnTap) {
            box.classList.add('is-tap-dismiss');
            backdrop.addEventListener('click', () => finish(dismissValue));
            trackOverlay(backdrop, () => finish(dismissValue));
        } else {
            onBackdropClick(backdrop, () => finish(dismissValue));
        }
        document.addEventListener('keydown', onKey, true);
        document.body.appendChild(backdrop);
        // preventScroll: on a screen too short even for the box's fixed parts
        // the box itself scrolls (style.css), and focusing the button at its
        // end would open it at the bottom.
        if (deliberate) {
            // On the box, off whatever opened it: Enter would press that again.
            box.tabIndex = -1;
            box.focus({ preventScroll: true });
        } else actionBtn?.focus({ preventScroll: true });
    });
}

export interface ConfirmOptions {
    okLabel?: string;
    cancelLabel?: string;
    /** Style the affirmative button as destructive. */
    danger?: boolean;
    /** Render the message AND button labels as markup - static app copy only,
     *  nothing untrusted. */
    html?: boolean;
    /** Which button is the default (focused, Enter, primary-styled). 'ok'
     *  unless the affirmative is a pushy upsell - then 'cancel' keeps the
     *  quiet dismissal as the path of least resistance. */
    primary?: 'ok' | 'cancel';
}

/** Resolves true if the user confirms, false on cancel / backdrop / Escape. */
export function confirmDialog(message: string, opts: ConfirmOptions = {}): Promise<boolean> {
    const cancelIsPrimary = opts.primary === 'cancel';
    return showDialog(
        message,
        [
            { label: opts.cancelLabel ?? t('Cancel'), value: false, action: cancelIsPrimary },
            {
                label: opts.okLabel ?? t('OK'),
                value: true,
                action: !cancelIsPrimary,
                danger: opts.danger ?? false,
            },
        ],
        false,
        { asHtml: opts.html ?? false }
    );
}

/** A one-button acknowledgement. Resolves once dismissed. `html: true`
 *  renders the message as markup - static app copy only, nothing untrusted.
 *  `dismissOnTap: true` closes it on a tap anywhere, with the button
 *  centered. */
export function alertDialog(
    message: string,
    okLabel?: string,
    opts: { html?: boolean; dismissOnTap?: boolean } = {}
): Promise<void> {
    return showDialog(
        message,
        [{ label: okLabel ?? t('OK'), value: true, action: true }],
        true,
        {
            asHtml: opts.html ?? false,
            dismissOnTap: opts.dismissOnTap ?? false,
            centerButtons: opts.dismissOnTap ?? false,
        }
    ).then(() => undefined);
}

export interface ChoiceSpec {
    label: string;
    /** Returned when picked. */
    value: string;
    /** The default: focused on open, triggered by Enter, styled primary. */
    action?: boolean;
}

export interface ChoiceOptions {
    cancelLabel?: string;
    /** Dismiss with a top-right × instead of a Cancel button, keeping the
     *  button row to the real choices. */
    closeX?: boolean;
    /** Content between the message and the buttons. */
    extra?: HTMLElement;
    /** Content below the buttons: a secondary route the caller wires itself
     *  (it doesn't resolve the dialog). */
    footer?: HTMLElement;
    /** Center the button row rather than right-aligning it. */
    centerButtons?: boolean;
    /** Render the message and labels as markup: static app copy only. */
    html?: boolean;
    /** For a question that must be answered on purpose: no button is focused
     *  on open, and Enter presses only one focused since. */
    deliberate?: boolean;
}

/**
 * More than two ways forward. Resolves to the picked `value`, or null on
 * dismissal (Cancel / × / backdrop / Escape).
 */
export function choiceDialog(
    message: string,
    choices: ChoiceSpec[],
    opts: ChoiceOptions = {}
): Promise<string | null> {
    const cancel: ButtonSpec<string | null>[] = opts.closeX
        ? []
        : [{ label: opts.cancelLabel ?? t('Cancel'), value: null }];
    return showDialog<string | null>(
        message,
        [...cancel, ...choices],
        null,
        {
            asHtml: opts.html ?? false,
            extra: opts.extra,
            footer: opts.footer,
            closeX: opts.closeX ?? false,
            centerButtons: opts.centerButtons ?? false,
            deliberate: opts.deliberate ?? false,
        }
    );
}

export interface PickSpec {
    /** Shown as plain text, clamped to a few lines (style.css .app-dialog-pick-text). */
    label: string;
    /** Returned when tapped. */
    value: string;
}

/**
 * One tap from a short list of rows (e.g. lines to report), with `choices` as
 * quieter buttons under it for a way out of the list. Resolves to the tapped
 * value, or null on dismissal (× / backdrop / Escape). Nothing is focused on
 * open, so a stray Enter dismisses rather than picks.
 */
export function pickDialog(
    message: string,
    picks: PickSpec[],
    opts: { choices?: PickSpec[] } = {}
): Promise<string | null> {
    return showDialog<string | null>(message, opts.choices ?? [], null, {
        picks,
        closeX: true,
        centerButtons: true,
    });
}

export interface ConfirmTypedOptions {
    /** Phrase the user must type (matched trimmed + case-insensitively) before
     *  the affirmative button enables. */
    requiredText: string;
    okLabel?: string;
    cancelLabel?: string;
    /** Style the affirmative button as destructive. */
    danger?: boolean;
}

/**
 * Affirmative button stays disabled until the user types `requiredText`: extra
 * friction for irreversible actions (account deletion). Separate from
 * showDialog because it carries an input.
 */
export function confirmTypedDialog(message: string, opts: ConfirmTypedOptions): Promise<boolean> {
    return new Promise((resolve) => {
        if (typeof document === 'undefined') {
            resolve(false);
            return;
        }
        const backdrop = document.createElement('div');
        backdrop.className = 'app-dialog-backdrop';
        const box = document.createElement('div');
        box.className = 'app-dialog';
        box.setAttribute('role', 'dialog');
        box.setAttribute('aria-modal', 'true');

        const msg = document.createElement('p');
        msg.className = 'app-dialog-message';
        msg.textContent = message;
        box.appendChild(msg);

        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'app-dialog-input';
        input.placeholder = opts.requiredText;
        input.setAttribute('aria-label', t('Type {text} to confirm', { text: opts.requiredText }));
        input.autocomplete = 'off';
        input.autocapitalize = 'off';
        input.spellcheck = false;
        box.appendChild(input);

        const btnRow = document.createElement('div');
        btnRow.className = 'app-dialog-buttons';

        let settled = false;
        const finish = (v: boolean): void => {
            if (settled) return;
            settled = true;
            document.removeEventListener('keydown', onKey, true);
            backdrop.remove();
            resolve(v);
        };
        const matches = (): boolean =>
            input.value.trim().toLowerCase() === opts.requiredText.trim().toLowerCase();

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.textContent = opts.cancelLabel ?? t('Cancel');
        cancelBtn.className = 'btn btn-small btn-secondary';
        cancelBtn.addEventListener('click', () => finish(false));

        const okBtn = document.createElement('button');
        okBtn.type = 'button';
        okBtn.textContent = opts.okLabel ?? t('Confirm');
        okBtn.className = `btn btn-small ${opts.danger ? 'btn-danger' : 'btn-begin'}`;
        okBtn.disabled = true;
        okBtn.addEventListener('click', () => {
            if (!okBtn.disabled) finish(true);
        });

        input.addEventListener('input', () => {
            okBtn.disabled = !matches();
        });

        const onKey = (e: KeyboardEvent): void => {
            if (e.key === 'Escape') {
                e.preventDefault();
                finish(false);
            } else if (e.key === 'Enter') {
                e.preventDefault();
                if (matches()) finish(true);
            }
        };

        btnRow.appendChild(cancelBtn);
        btnRow.appendChild(okBtn);
        box.appendChild(btnRow);
        backdrop.appendChild(box);
        onBackdropClick(backdrop, () => finish(false));
        document.addEventListener('keydown', onKey, true);
        document.body.appendChild(backdrop);
        input.focus();
    });
}
