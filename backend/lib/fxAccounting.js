'use strict';

const Decimal = require('decimal.js').clone({ precision: 40 });

function fail(message, status = 400) {
    const error = new Error(message);
    error.status = status;
    throw error;
}
function currency(value) {
    const code = String(value || '').trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(code)) fail('کد ارز باید سه حرف انگلیسی باشد (مانند USD یا IRR)');
    return code;
}
function amount(value) {
    const raw = String(value == null ? '' : value).trim();
    if (!/^\d{1,18}(\.\d{1,8})?$/.test(raw)) fail('مبلغ باید مثبت و حداکثر دارای ۸ رقم اعشار باشد');
    const n = new Decimal(raw);
    if (!n.gt(0)) fail('مبلغ باید بزرگ‌تر از صفر باشد');
    return n;
}
const str = (n) => new Decimal(n).toFixed(8);
function account(value) {
    const code = String(value || '').trim();
    if (!/^(cash|bank|customer):[\p{L}\p{N} _-]{1,64}$/u.test(code)) fail('نام حساب نامعتبر است');
    return code;
}
function balances(entries) {
    const map = new Map();
    for (const entry of entries) {
        for (const line of entry.lines) {
            const key = line.account + '/' + line.currency;
            const row = map.get(key) || { account: line.account, currency: line.currency, quantity: new Decimal(0), value: new Decimal(0) };
            row.quantity = row.quantity.plus(line.quantity);
            row.value = row.value.plus(line.value);
            map.set(key, row);
        }
    }
    return map;
}
function makePosting(input, entries, base) {
    const lines = [];
    let profit = new Decimal(0);
    const positions = balances(entries);
    function line(acc, cur, qty, value) {
        lines.push({ account: acc, currency: cur, quantity: str(qty), value: str(value) });
    }
    function cost(acc, cur, qty) {
        const p = positions.get(acc + '/' + cur);
        if (!p || p.quantity.lt(qty)) fail('موجودی حساب برای این عملیات کافی نیست', 409);
        return qty.eq(p.quantity) ? p.value : p.value.mul(qty).div(p.quantity).toDecimalPlaces(8);
    }
    function valuation(cur, qty) {
        return cur === base ? qty : amount(input.baseValue);
    }
    const kind = input.kind;
    if (['opening', 'receive', 'income'].includes(kind)) {
        const cur = currency(input.currency), qty = amount(input.amount), acc = account(input.account);
        const val = valuation(cur, qty);
        line(acc, cur, qty, val);
        const counter = kind === 'receive' ? account(input.counterAccount) : kind === 'opening' ? 'equity:opening' : 'pnl:income';
        if (counter === acc) fail('حساب‌های دو طرف سند باید متفاوت باشند');
        line(counter, cur, qty.neg(), val.neg());
        if (kind === 'income') profit = val;
    } else if (['pay', 'expense', 'transfer'].includes(kind)) {
        const cur = currency(input.currency), qty = amount(input.amount), from = account(input.account);
        const val = cost(from, cur, qty);
        const to = kind === 'transfer' ? account(input.toAccount) : kind === 'expense' ? 'pnl:expense' : account(input.counterAccount);
        if (from === to) fail('حساب مبدا و مقصد باید متفاوت باشند');
        line(from, cur, qty.neg(), val.neg());
        line(to, cur, qty, val);
        if (kind === 'expense') profit = val.neg();
    } else if (kind === 'trade') {
        const sold = currency(input.payCurrency), bought = currency(input.receiveCurrency);
        if (sold === bought) fail('ارزهای معامله باید متفاوت باشند');
        const pay = amount(input.payAmount), receive = amount(input.receiveAmount);
        const from = account(input.account), to = account(input.toAccount);
        const val = bought === base ? receive : sold === base ? pay : amount(input.baseValue);
        const carrying = cost(from, sold, pay);
        profit = val.minus(carrying);
        line(to, bought, receive, val);
        line('fx:clearing', bought, receive.neg(), val.neg());
        line(from, sold, pay.neg(), carrying.neg());
        line('fx:clearing', sold, pay, val);
        // P&L is a valuation-only line in the reporting currency, with no currency units.
        line('pnl:fx', base, 0, profit.neg());
    } else fail('نوع عملیات نامعتبر است');
    const total = lines.reduce((sum, l) => sum.plus(l.value), new Decimal(0));
    if (!total.isZero()) fail('سند تراز نیست', 500);
    return { lines, profit: str(profit) };
}

module.exports = { Decimal, fail, currency, amount, account, str, balances, makePosting };
