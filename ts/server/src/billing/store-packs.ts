/**
 * Credit packs sold through the phone stores (meditation-pal-6g32): the App
 * Store now, Google Play later, under the same product ids. The store sets and
 * shows the price; the server only maps a product id to the credits it buys.
 *
 * A product id is permanent and its credit count never changes: a store keeps
 * old transactions (and refunds them) under the id they were bought with, so a
 * new size or price curve means a new id. Adding a pack is a row here plus the
 * matching consumable in each store's console.
 */

export interface StorePack {
    productId: string;
    credits: number;
    /** The US price set in the store console, for the solvency check at boot
     *  and the admin revenue estimate. The buyer sees the store's own localized
     *  price, never this. */
    priceUsdCents: number;
}

export const STORE_PACKS: readonly StorePack[] = [
    { productId: 'clouds_40', credits: 40, priceUsdCents: 599 },
    { productId: 'clouds_88', credits: 88, priceUsdCents: 1199 },
    { productId: 'clouds_190', credits: 190, priceUsdCents: 2399 },
    { productId: 'clouds_420', credits: 420, priceUsdCents: 4799 },
];

export function storePackById(productId: string): StorePack | undefined {
    return STORE_PACKS.find((p) => p.productId === productId);
}

/** Where a store transaction came from, as it appears in ledger reasons. A
 *  sandbox purchase (TestFlight, App Review, a sandbox account) costs its
 *  buyer nothing, so it is kept apart from real money everywhere. */
export type StoreSource = 'apple' | 'apple-sandbox';

/** The ledger reason that credits a store transaction. Unique per transaction,
 *  so idx_ledger_purchase_ref lets the client relay and the store's
 *  notification race and still credit once. */
export function storePurchaseReason(productId: string, source: StoreSource, transactionId: string): string {
    return `purchase:${productId}:${source}:${transactionId}`;
}

/** The ledger reason that claws a store transaction back on a refund. */
export function storeRefundReason(source: StoreSource, transactionId: string): string {
    return `refund:${source}:${transactionId}`;
}

/** The ledger reason that gives clawed-back credits back when a store reverses
 *  its refund. A 'purchase' entry, so it is idempotent like one. */
export function storeRefundReversedReason(source: StoreSource, transactionId: string): string {
    return `refund_reversed:${source}:${transactionId}`;
}

/** A purchase entry credited by a store sandbox: no money changed hands. */
export function isSandboxPurchaseReason(reason: string): boolean {
    return /^(purchase|refund_reversed):([^:]+:)?[a-z]+-sandbox:/.test(reason);
}

/** The store pack a real (not sandbox) store purchase entry bought, if any. */
export function storePackForReason(reason: string): StorePack | undefined {
    const m = /^purchase:([^:]+):apple:/.exec(reason);
    return m ? storePackById(m[1]!) : undefined;
}
