'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../src/index.js'), 'utf8');

// Puppeteer serializes callbacks: Node's lexical helpers do NOT accompany them.
// Execute the actual browser callbacks in a separate realm, rather than mocks
// that accidentally retain the Node closure and conceal ReferenceErrors.
function evaluateCallback(section, window) {
    const start = source.indexOf('client.pupPage.evaluate(() => {', source.indexOf(section));
    const from = start + 'client.pupPage.evaluate('.length;
    const end = source.indexOf('\n            })', from);
    // The hook closes at eight spaces; the poll callback at twelve.
    const hookEnd = source.indexOf('\n        });', from);
    const to = section.includes('hookIncoming') ? hookEnd : end;
    return vm.runInNewContext('(' + source.slice(from, to) + '\n})()', { window, setTimeout });
}
function message(id, overrides = {}) {
    return {
        id: { id, remote: '123456789@c.us' },
        from: '123456789@c.us',
        body: 'Incoming fixture',
        t: Math.floor(Date.now() / 1000),
        type: 'chat',
        ...overrides,
    };
}

test('poll callback reads new incoming text/media without Node lexical helpers', () => {
    const rows = [
        message('text'),
        message('photo', {
            type: 'image',
            body: '/9j/' + 'A'.repeat(300),
            caption: 'Photo caption',
        }),
        message('own', { fromMe: true }),
        message('old', { t: 1 }),
    ];
    const packed = evaluateCallback('async function pollUnreadIncomingMessages()', {
        Store: { Msg: { models: rows }, Chat: { models: [] } },
    });
    assert.equal(packed.length, 2);
    assert.equal(packed[0].body, 'Incoming fixture');
    assert.equal(packed[1].body, 'Photo caption');
    assert.equal(packed[1].hasMedia, true);
});

test('observer callback forwards new messages in its isolated browser realm', async () => {
    let added;
    const received = [];
    const window = {
        Store: {
            Msg: {
                on: (event, cb) => {
                    assert.equal(event, 'add');
                    added = cb;
                },
            },
        },
        __kayaInboundMessage: (raw) => received.push(raw),
    };
    assert.equal(evaluateCallback('async function hookIncomingMessageObserver()', window), true);
    added(message('hook'));
    added(message('own', { fromMe: true }));
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(received.length, 1);
    assert.equal(received[0].body, 'Incoming fixture');
    // Reattaching to the same Store must not install duplicate listeners.
    assert.equal(evaluateCallback('async function hookIncomingMessageObserver()', window), true);
});

test('restored CONNECTED state starts reception once without restarting an active poller', async () => {
    let intervals = 0;
    let hooks = 0;
    const context = vm.createContext({
        client: { pupPage: {}, getState: async () => 'CONNECTED' },
        isClientReady: false,
        connectionPhase: null,
        isClientStarting: false,
        lastReadyAt: 0,
        healthCheckFailCount: 0,
        inboundPollTimer: null,
        inboundPollBusy: false,
        redisClient: { set: async () => {} },
        waRedisKey: (key) => key,
        logger: { info() {}, warn() {} },
        hookIncomingMessageObserver: async () => {
            hooks++;
        },
        pollUnreadIncomingMessages: async () => {},
        setInterval: () => {
            intervals++;
            return 1;
        },
        clearInterval() {},
        setTimeout: () => 1,
    });
    for (const name of [
        'stopInboundPoll',
        'startInboundPoll',
        'ensureInboundReception',
        'tryRestoreWhatsAppReady',
    ]) {
        const start = source.indexOf(
            (name.startsWith('try') ? 'async ' : '') + 'function ' + name + '('
        );
        vm.runInContext(source.slice(start, source.indexOf('\n}', start) + 2), context);
    }
    assert.equal(await context.tryRestoreWhatsAppReady(), true);
    context.ensureInboundReception();
    assert.equal(intervals, 1);
    assert.equal(hooks, 2);
});
