# Reviewed security dependency upgrades

Multer is upgraded to 2.5.x, Nodemailer to 10.6.x, and the WhatsApp browser driver is pinned to Puppeteer 25.19.0. Gateway requires Node.js 22.12 or newer; upgrade the runtime before merging/deploying this branch. Puppeteer 25 uses ESM and asynchronous executablePath/defaultArgs APIs. The existing gateway only uses the compatible client launch/connect options. CI checks the actual CommonJS client constructor, browser launch, page evaluation and function binding without connecting to WhatsApp or using real account sessions.

Exposed historical credentials remain a blocking finding until their owner confirms rotation/revocation. This upgrade does not approve or suppress active credentials.
