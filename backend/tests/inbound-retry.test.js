'use strict';
process.env.NODE_ENV = 'test';
process.env.USE_SQLITE = 'true';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const models = require('../models');
assert.equal(models.sequelize.options.storage, ':memory:');
const gateway = require('../lib/gatewayClient');
let sends = 0;
gateway.gatewayGet = async () => ({ data: {} });
gateway.sendWhatsAppMessage = async () => {
    sends++;
    throw new Error('No live transport allowed');
};
require('../services/autoMessages').maybeSendEmployeeIntro = async () => {
    sends++;
};
const { processIncomingMessage } = require('../services/incomingMessage');
const { isDelayedInbound } = require('../lib/inboundMessageLease');
const logger = { debug() {}, info() {}, warn() {}, error() {} };

async function main() {
    await models.sequelize.sync({ force: true });
    const now = Date.now();
    assert(isDelayedInbound(Math.floor((now - 1800000) / 1000), now));
    assert(isDelayedInbound(now - 1800000, now));
    assert(!isDelayedInbound(now, now));
    assert(!isDelayedInbound(null, now));
    const payload = {
        id: 'fixture-' + randomUUID(),
        from: '15550001122@c.us',
        to: '15550002222@c.us',
        body: 'Synthetic delayed inbound',
        type: 'chat',
        timestamp: Math.floor((now - 1800000) / 1000),
        fromMe: false,
        contact: { name: 'Synthetic contact' },
        chat: { id: '15550001122@c.us', isGroup: false },
    };
    const dependencies = { logger, redisClient: { isStub: true }, io: null, rabbitChannel: null };
    const originalCreate = models.Message.create;
    models.Message.create = async () => {
        throw new Error('Synthetic database outage');
    };
    await assert.rejects(
        processIncomingMessage(payload, dependencies),
        /Synthetic database outage/
    );
    models.Message.create = originalCreate;
    await processIncomingMessage(payload, dependencies);
    const before = await models.Message.findOne({ where: { whatsappId: payload.id }, raw: true });
    assert(before, 'Retry must persist after a failed insert');
    await Promise.all(
        Array.from({ length: 15 }, () => processIncomingMessage(payload, dependencies))
    );
    assert.equal(await models.Message.count({ where: { whatsappId: payload.id } }), 1);
    assert.deepEqual(
        await models.Message.findOne({ where: { whatsappId: payload.id }, raw: true }),
        before
    );
    assert.equal(sends, 0, 'Delayed inbound retry cannot send welcome, assignment or AI messages');
    console.log(
        'Inbound retry: real SQLite failure/retry, 15 duplicate deliveries, unchanged committed row and no delayed auto-send passed'
    );
    await models.sequelize.close();
}
main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
