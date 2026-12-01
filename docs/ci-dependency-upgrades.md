# Reviewed security dependency upgrades

Multer is upgraded to 2.5.x, Nodemailer to 10.6.x, and the WhatsApp browser driver is pinned to Puppeteer 25.19.0. Gateway requires Node.js 22.12 or newer; upgrade the runtime before merging/deploying this branch. Puppeteer 25 uses ESM and asynchronous executablePath/defaultArgs APIs. The existing gateway only uses the compatible client launch/connect options. CI checks the actual CommonJS client constructor, browser launch, page evaluation and function binding without connecting to WhatsApp or using real account sessions.

Exposed historical credentials remain a blocking finding until their owner confirms rotation/revocation. This upgrade does not approve or suppress active credentials.

Application images run as non-root users. The gateway browser cache is installed in /app and owned by node. Nginx serves on container port 8080 (host port 3000 remains unchanged). Docker build contexts exclude local credentials, database files and session/upload state. Existing host bind mounts must grant UID 1000 write access to backend/gateway writable directories before rollout. CI builds all three images, checks their configured users and the frontend HTTP response, and launches a browser inside the gateway image without connecting to WhatsApp.
