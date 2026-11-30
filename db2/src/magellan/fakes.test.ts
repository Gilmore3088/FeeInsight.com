// Test helpers only: a fake web and a fake model. No real site is fetched and no money is spent.

import { createModelClient, InMemoryLedger, type Transport, type TransportRequest } from '../model/wrapper.ts';
import type { HttpGet, HttpResponse } from './fetcher.ts';

export type Page = string | Buffer | { status?: number; type?: string; body?: string | Buffer; headers?: Record<string, string> };

/** A fake web: a map from address to answer. Anything not listed answers 404. */
export function fakeWeb(pages: Record<string, Page>) {
  const requests: { url: string; headers: Record<string, string>; at: number }[] = [];
  let clock = 0;
  const http: HttpGet = async (url, headers) => {
    requests.push({ url, headers, at: clock });
    const p = pages[url];
    if (p === undefined) return { status: 404, headers: {}, body: Buffer.from('') };
    const o = typeof p === 'string' || Buffer.isBuffer(p) ? { body: p } : p;
    const body = Buffer.isBuffer(o.body) ? o.body : Buffer.from(o.body ?? '');
    const type = o.type ?? (url.endsWith('.pdf') ? 'application/pdf' : url.endsWith('.txt') ? 'text/plain' : 'text/html; charset=utf-8');
    const res: HttpResponse = { status: o.status ?? 200, headers: { 'content-type': type, ...(o.headers ?? {}) }, body };
    return res;
  };
  return {
    http, requests,
    now: () => clock,
    sleep: async (ms: number) => { clock += ms; },
    paths: () => requests.map((r) => r.url),
  };
}

export const PDF_WITH_TEXT = (label: string) => Buffer.from(`%PDF-1.7\n1 0 obj << /Type /Font >> endobj\n(${label})\n%%EOF`);

/** A fake model behind the real capped wrapper. Replies are given in order; the last repeats. */
export function fakeModel(replies: (string | object)[], capUsd = 400) {
  const requests: TransportRequest[] = [];
  const transport: Transport = async (r) => {
    requests.push(r);
    const reply = replies[Math.min(requests.length - 1, replies.length - 1)];
    return { text: typeof reply === 'string' ? reply : JSON.stringify(reply), usage: { inputTokens: 1000, outputTokens: 100 } };
  };
  const ledger = new InMemoryLedger();
  const client = createModelClient({
    transport, prices: { m: { inputPerMillion: 2, outputPerMillion: 10 } }, capUsd, pauseAtUsd: capUsd, ledger,
    now: () => new Date('2026-11-30T00:00:00Z'),
  });
  return { client, requests, ledger };
}
