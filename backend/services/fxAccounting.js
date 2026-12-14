'use strict';

const { Transaction: SqlTransaction } = require('sequelize');
const models = require('../models');
const { requirePanelSettingsKey, getCurrentTenantId } = require('../lib/tenantContext');
const { Decimal, fail, currency, str, balances, makePosting } = require('../lib/fxAccounting');
let sqliteWrites = Promise.resolve();
function serializeSqliteWrite(work) {
    if (models.sequelize.getDialect() !== 'sqlite') return work();
    const result = sqliteWrites.then(work, work);
    sqliteWrites = result.catch(() => {});
    return result;
}

async function getBook() {
    return models.FxAccountingBook.findOne({ where: { panelKey: requirePanelSettingsKey() } });
}
async function setupBook(baseCurrency) {
    const base = currency(baseCurrency);
    const [book] = await models.FxAccountingBook.findOrCreate({
        where: { panelKey: requirePanelSettingsKey() },
        defaults: { baseCurrency: base, tenantId: getCurrentTenantId() },
    });
    if (book.baseCurrency !== base) fail('ارز مبنا پس از ایجاد دفتر قابل تغییر نیست', 409);
    return book;
}
async function post(input, user, receiptId = null) {
    const book = await getBook();
    if (!book) fail('ابتدا مدیر باید ارز مبنا را تعیین کند', 409);
    const requestId = String(input.requestId || '');
    if (!/^[a-zA-Z0-9:_-]{8,100}$/.test(requestId)) fail('شناسه یکتای درخواست لازم است');
    return serializeSqliteWrite(() => models.sequelize.transaction({ type: SqlTransaction.TYPES.IMMEDIATE }, async (transaction) => {
        // First acquire the book's write lock, then read inventory. Works across processes.
        await models.FxAccountingBook.increment('revision', { where: { id: book.id }, transaction });
        const prior = await models.FxAccountingEntry.findOne({ where: { bookId: book.id, requestId }, transaction });
        if (prior) {
            if (JSON.stringify(prior.payload) !== JSON.stringify(input) || (prior.receiptId || null) !== receiptId) fail('شناسه درخواست قبلاً برای عملیات دیگری استفاده شده است', 409);
            return prior;
        }
        let receipt = null;
        if (receiptId) {
            receipt = await models.FxReceiptDraft.findOne({ where: { id: receiptId, panelKey: book.panelKey }, transaction });
            if (!receipt || receipt.status !== 'pending') fail('فیش قبلاً تأیید شده یا موجود نیست', 409);
        }
        const entries = await models.FxAccountingEntry.findAll({ where: { bookId: book.id }, transaction });
        let posting;
        if (input.kind === 'reversal') {
            const original = entries.find((e) => e.id === input.entryId);
            if (!original || original.kind === 'reversal' || entries.some((e) => e.payload.entryId === original.id && e.kind === 'reversal')) fail('این سند قابل برگشت نیست', 409);
            posting = {
                profit: str(new Decimal(original.profit).neg()),
                lines: original.lines.map((l) => ({ ...l, quantity: str(new Decimal(l.quantity).neg()), value: str(new Decimal(l.value).neg()) })),
            };
            const after = balances(entries.concat([{ lines: posting.lines }]));
            for (const p of after.values()) {
                if (/^(cash|bank):/.test(p.account) && (p.quantity.lt(0) || p.value.lt(0) || (p.quantity.isZero() && !p.value.isZero()))) fail('برگشت سند با موجودی فعلی سازگار نیست؛ ابتدا عملیات وابسته را برگشت دهید', 409);
            }
        } else posting = makePosting(input, entries, book.baseCurrency);
        const entry = await models.FxAccountingEntry.create({
            tenantId: getCurrentTenantId(), bookId: book.id, requestId,
            kind: input.kind, description: String(input.description || '').slice(0, 500),
            userId: user.id, receiptId, payload: input, ...posting,
        }, { transaction });
        if (receipt) await receipt.update({ status: 'approved', approvedBy: user.id, entryId: entry.id, fields: input.receiptFields || receipt.fields }, { transaction });
        return entry;
    }));
}
async function report() {
    const book = await getBook();
    if (!book) return { book: null, balances: [], entries: [], profitToday: '0', profitMonth: '0' };
    const entries = await models.FxAccountingEntry.findAll({ where: { bookId: book.id }, order: [['createdAt', 'ASC'], ['id', 'ASC']] });
    const now = new Date();
    // UTC boundaries are explicit in the UI and exported report.
    const today = now.toISOString().slice(0, 10), month = today.slice(0, 7);
    let profitToday = new Decimal(0), profitMonth = new Decimal(0);
    for (const e of entries) {
        const date = new Date(e.createdAt).toISOString();
        if (date.startsWith(today)) profitToday = profitToday.plus(e.profit);
        if (date.startsWith(month)) profitMonth = profitMonth.plus(e.profit);
    }
    return {
        book, timeZone: 'UTC', profitToday: str(profitToday), profitMonth: str(profitMonth),
        balances: Array.from(balances(entries).values()).map((p) => ({
            account: p.account, currency: p.currency, quantity: str(p.quantity), value: str(p.value),
            averageCost: p.quantity.isZero() ? '0' : str(p.value.div(p.quantity)),
        })),
        entries: entries.slice(-200).reverse(),
    };
}

module.exports = { getBook, setupBook, post, report };
