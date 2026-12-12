'use strict';

// A timeout does not cancel a provider send. Never retry/fail over an uncertain send.
function isAmbiguousDeliveryError(error) {
    return ['ECONNABORTED', 'ETIMEDOUT', 'ECONNRESET', 'EPIPE', 'DELIVERY_UNKNOWN'].includes(error && error.code)
        || /timeout|socket hang up/i.test(String(error && (error.response?.data?.error || error.message) || ''));
}

module.exports = { isAmbiguousDeliveryError };
