import { describe, it, expect, vi, afterEach } from 'vitest';

import { uploadTimedFetch } from '../ui/src/adapters/upload-timed-fetch.js';
import { isNetworkFailure } from '../ui/src/net-retry.js';

/** Just enough of XMLHttpRequest to drive one request by hand. */
class FakeXhr {
    static last: FakeXhr | null = null;
    method = '';
    url = '';
    headers: Record<string, string> = {};
    body: unknown = undefined;
    responseType = '';
    status = 0;
    statusText = '';
    response: ArrayBuffer | null = null;
    responseHeaders = '';
    aborted = false;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onabort: (() => void) | null = null;
    private uploadLoad: Array<() => void> = [];
    upload = {
        addEventListener: (type: string, fn: () => void) => {
            if (type === 'load') this.uploadLoad.push(fn);
        },
    };
    constructor() {
        FakeXhr.last = this;
    }
    open(method: string, url: string): void {
        this.method = method;
        this.url = url;
    }
    setRequestHeader(k: string, v: string): void {
        this.headers[k] = v;
    }
    send(body: unknown): void {
        this.body = body;
    }
    abort(): void {
        this.aborted = true;
        this.onabort?.();
    }
    getAllResponseHeaders(): string {
        return this.responseHeaders;
    }
    sent(): void {
        for (const fn of this.uploadLoad) fn();
    }
    answer(status: number, text: string, headers = ''): void {
        this.status = status;
        this.statusText = status === 200 ? 'OK' : '';
        this.response = new TextEncoder().encode(text).buffer as ArrayBuffer;
        this.responseHeaders = headers;
        this.onload?.();
    }
}

afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    FakeXhr.last = null;
});

describe('uploadTimedFetch', () => {
    it('sends the POST as given, says when its body has gone, and resolves the reply as a Response', async () => {
        vi.stubGlobal('XMLHttpRequest', FakeXhr);
        vi.useFakeTimers({ toFake: ['performance'] });
        const body = new Int16Array([1, 2, 3]).buffer;
        const onSent = vi.fn();
        const reply = uploadTimedFetch(
            'https://cloud.example/cloud/v1/stt?format=i16',
            { method: 'POST', headers: { 'content-type': 'application/octet-stream', authorization: 'Bearer t' }, body },
            onSent
        );
        const xhr = FakeXhr.last!;
        expect(xhr.method).toBe('POST');
        expect(xhr.url).toBe('https://cloud.example/cloud/v1/stt?format=i16');
        expect(xhr.headers).toEqual({ 'content-type': 'application/octet-stream', authorization: 'Bearer t' });
        expect(xhr.body).toBe(body);
        expect(xhr.responseType).toBe('arraybuffer');

        vi.advanceTimersByTime(250);
        xhr.sent();
        expect(onSent).toHaveBeenCalledWith(performance.now());
        xhr.answer(200, '{"text":"Hi.","model":"gpt-transcribe"}', 'content-type: application/json\r\nx-a: b\r\n');
        const res = await reply;
        expect(res.status).toBe(200);
        expect(res.headers.get('x-a')).toBe('b');
        expect(await res.json()).toEqual({ text: 'Hi.', model: 'gpt-transcribe' });
    });

    it('resolves an error status as fetch would, body and all', async () => {
        vi.stubGlobal('XMLHttpRequest', FakeXhr);
        const reply = uploadTimedFetch('https://x/stt', { method: 'POST', body: new ArrayBuffer(2) });
        FakeXhr.last!.answer(502, '{"error":"provider_error"}');
        const res = await reply;
        expect(res.ok).toBe(false);
        expect(res.status).toBe(502);
        expect(await res.text()).toBe('{"error":"provider_error"}');
    });

    it('rejects a dropped connection with a TypeError, so it reads as a network failure', async () => {
        vi.stubGlobal('XMLHttpRequest', FakeXhr);
        const reply = uploadTimedFetch('https://x/stt', { method: 'POST', body: new ArrayBuffer(2) });
        FakeXhr.last!.onerror!();
        const err = await reply.catch((e: unknown) => e);
        expect(err).toBeInstanceOf(TypeError);
        expect(isNetworkFailure(err)).toBe(true);
    });

    it('aborts the request when its signal fires, and rejects as fetch does', async () => {
        vi.stubGlobal('XMLHttpRequest', FakeXhr);
        const ac = new AbortController();
        const reply = uploadTimedFetch('https://x/stt', { method: 'POST', body: new ArrayBuffer(2), signal: ac.signal });
        ac.abort();
        const err = await reply.catch((e: unknown) => e);
        expect(FakeXhr.last!.aborted).toBe(true);
        expect((err as DOMException).name).toBe('AbortError');
        expect(isNetworkFailure(err)).toBe(false);
    });

    it('is plain fetch where there is no XMLHttpRequest, and never reports an upload', async () => {
        const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
        vi.stubGlobal('fetch', fetchMock);
        const onSent = vi.fn();
        const init = { method: 'POST', body: new ArrayBuffer(2) };
        const res = await uploadTimedFetch('https://x/stt', init, onSent);
        expect(res.status).toBe(200);
        expect(fetchMock).toHaveBeenCalledWith('https://x/stt', init);
        expect(onSent).not.toHaveBeenCalled();
    });
});
