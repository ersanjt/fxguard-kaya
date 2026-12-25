'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '../public/js/dashboard/src');
function testNotificationAudio() {
    const dashboard = fs.readFileSync(path.join(root, '../../dashboard.js'), 'utf8');
    const player = dashboard.slice(dashboard.indexOf('const notificationTones'), dashboard.indexOf('function playCallRingtone'));
    const notes = [];
    const audio = {
        state: 'suspended',
        currentTime: 12,
        resume: async () => {},
        createOscillator() {
            return { frequency: {}, connect() {}, stop() {}, start(time) { notes.push([this.frequency.value, time]); } };
        },
        createGain() {
            return { connect() {}, gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} } };
        },
    };
    const context = vm.createContext({
        document: { addEventListener() {} },
        window: { AudioContext: class { constructor() { return audio; } } },
    });
    vm.runInContext(player, context);
    assert.equal(context.playNotificationSound('conversation'), false);
    assert.equal(notes.length, 0);
    audio.state = 'running';
    for (const [kind, expected] of Object.entries({
        conversation: [[880, 12]],
        internal: [[523.25, 12], [659.25, 12.12]],
        alert: [[784, 12], [659.25, 12.15], [523.25, 12.30]],
    })) {
        assert.equal(context.playNotificationSound(kind), true);
        assert.deepEqual(notes.splice(0), expected);
    }
    assert.match(dashboard, /notifyIncoming && .*playNotificationSound\('conversation'\)/);
    assert.match(dashboard, /socket.on\('internal_message', function\(data\) \{\s+playNotificationSound\('internal'\)/);
    assert.equal(dashboard.split("playNotificationSound('alert')").length - 1, 5);
    assert.equal(dashboard.split('echoCancellation: true, noiseSuppression: true, autoGainControl: true').length - 1, 4);
}
testNotificationAudio();
