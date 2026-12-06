/**
 * A fetch for one POST that also says when its body finished sending, which
 * fetch cannot: it goes through XMLHttpRequest, whose `upload` load event
 * marks it. The PCM speech engine uses it to split a transcription request
 * into the upload and the service answering (SttPassTiming.upMs).
 *
 * Chrome, the macOS WKWebView and the Android WebView all fire the event. It
 * marks the body handed to the network stack, not received: on a slow uplink
 * the last bytes the system buffers are still in flight, and count as the
 * service's time.
 *
 * Without XMLHttpRequest (Node, tests) it is plain fetch and `onSent` never
 * fires.
 */

export type UploadTimedFetch = (
    url: string,
    init: RequestInit,
    onSent?: (at: number) => void
) => Promise<Response>;

/** Statuses a Response must be built with no body for. */
const NULL_BODY = new Set([101, 103, 204, 205, 304]);

export const uploadTimedFetch: UploadTimedFetch = (url, init, onSent) => {
    if (typeof XMLHttpRequest === 'undefined') return globalThis.fetch(url, init);
    return new Promise<Response>((resolve, reject) => {
        const signal = init.signal;
        const aborted = (): unknown => signal?.reason ?? new DOMException('The operation was aborted.', 'AbortError');
        if (signal?.aborted) return reject(aborted());
        const xhr = new XMLHttpRequest();
        xhr.open(init.method ?? 'GET', url);
        xhr.responseType = 'arraybuffer';
        for (const [k, v] of new Headers(init.headers)) xhr.setRequestHeader(k, v);
        if (onSent) xhr.upload.addEventListener('load', () => onSent(performance.now()));
        const onAbort = (): void => xhr.abort();
        signal?.addEventListener('abort', onAbort, { once: true });
        const settle = (): void => signal?.removeEventListener('abort', onAbort);
        xhr.onload = () => {
            settle();
            const headers = new Headers();
            for (const line of xhr.getAllResponseHeaders().trim().split(/[\r\n]+/)) {
                const at = line.indexOf(':');
                if (at > 0) headers.append(line.slice(0, at).trim(), line.slice(at + 1).trim());
            }
            const body = NULL_BODY.has(xhr.status) ? null : (xhr.response as ArrayBuffer | null);
            resolve(new Response(body, { status: xhr.status, statusText: xhr.statusText, headers }));
        };
        // A TypeError, as fetch rejects with, so a dropped connection reads as
        // one (net-retry.ts isNetworkFailure).
        xhr.onerror = () => {
            settle();
            reject(new TypeError('Failed to fetch'));
        };
        xhr.onabort = () => {
            settle();
            reject(aborted());
        };
        xhr.send((init.body ?? null) as XMLHttpRequestBodyInit | null);
    });
};
