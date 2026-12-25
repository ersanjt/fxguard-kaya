const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createQuota } = require('../lib/navasanQuota');

async function run(dir) {
    let now = Date.now(), count = 0, status = 200;
    const records = [];
    const file = path.join(dir, 'quota.json');
    const init = () => createQuota({
        async get() {
            count++;
            return { status, data: { usd: { value: count } }, headers: { 'retry-after': '7200' } };
        }
    }, file, () => now, (...args) => records.push(args));
    let get = init();
    const url = 'https://fake.invalid/latest/?api_key=demo-A';
    const chart = url.replace('latest', 'ohlcSearch') + '&item=';
    const replies = await Promise.all(Array.from({ length: 100 }, (_, i) =>
        get(url, {}, i % 2 ? 'panel' : 'telegram')));
    replies[0].data.usd.value = 999;
    assert.equal((await get(url)).data.usd.value, 1);
    assert.equal(count, 1);
    for (let i = 0; i < 10; i++) await get(chart + i);
    await assert.rejects(get(chart + 11), /429/);
    assert.equal(count, 11);
    for (let i = 1; i < 20; i++) {
        now += 180000;
        await get(url);
    }
    assert.equal(count, 30);
    get = init();
    await assert.rejects(get(url), /429/);
    assert.equal(count, 30);
    now += 180000;
    status = 429;
    await assert.rejects(get(url), /Provider status 429/);
    now += 3700000;
    get = init();
    await assert.rejects(get(chart + 23), /Local cooldown/);
    assert.equal(count, 31);
    status = 200;
    await get(url + 'B');
    assert.equal(count, 32);
    now += 3500001;
    await get(url);
    assert.equal(count, 33);
    assert(!JSON.stringify(records).includes('demo-A'));
    assert(!fs.readFileSync(file, 'utf8').includes('demo-A'));
    assert.equal(records.length, 66);
    console.log('PASS Navasan concurrency, quota, restart, retry, isolation and recovery');
}
const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'navasan-'));
run(dir).finally(() => fs.rmSync(dir, { recursive: true, force: true }));
