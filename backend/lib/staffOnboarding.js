'use strict';

function staffOnboarding(user) {
    const phoneConfigured = /^\+?[1-9]\d{7,14}$/.test(String(user.phone || '').replace(/[\s()-]/g, ''));
    const profileComplete = !!(String(user.firstName || '').trim() && String(user.lastName || '').trim() && phoneConfigured);
    const securityReady = !!user.totpEnabled;
    const telegramLinked = /^\d+$/.test(String(user.telegramChatId || '').trim());
    return { profileComplete, phoneConfigured, securityReady, telegramLinked,
        ready: profileComplete && securityReady && telegramLinked };
}

module.exports = { staffOnboarding };
