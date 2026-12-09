# Engineering gate repairs

These changes are repository and CI repairs. They do not deploy or modify a running server, database, WhatsApp session, timer, environment file or installed APK.

- Refresh locked dependencies within supported ranges; replace the vulnerable MongoDB driver through Mongoose 9, update the SQLite driver to 6, and use patched Multer 2 and Nodemailer 10. Pin the patched archive-parser overrides. Node 22.22.2+ is required for the backend build.
- Remove obsolete MongoDB connection options unsupported by the upgraded driver. SQLite and backend business-flow tests run against the actual installed native driver.
- Launch the upgraded browser and exercise page evaluation, bindings and WhatsApp client construction on synthetic local content without connecting a real WhatsApp account.
- Build CI images with non-root runtime users and exclude local databases, environment files, sessions and uploads from build contexts.
- Pass SQLite paths as discrete process arguments rather than shell interpolation; the regression covers shell metacharacters and SQL quoting.
- Require an explicit administrator seed password. Existing accounts, passwords, roles and profile fields are preserved by the seed command; the regression rejects missing passwords and checks both existing/new-account behavior.
- Remove credential literals from current tracked examples. This does not revoke a historical credential. Real historical findings remain blocking until separately remediated and verified; no production value is changed by these source edits.
- `.gitleaksignore` contains individual historical fingerprints with reasons for reviewed fixtures, configuration variable names, public IndexNow verification data, illustrative documentation and verified retired credentials. It does not ignore entire paths, rules or still-valid credentials. Full-history scanning, SAST and HIGH/CRITICAL dependency/infrastructure scans remain mandatory.

Operational remediation is separate from the repository changes: on 2026-12-10, the owner authorized retirement of an exposed historical seed credential. Only the matching account credential was rotated; replacement login and rejection of previous credentials/sessions were verified, with profile and access fields preserved. Recovery material is encrypted outside the repository. An unrelated provider credential remains blocking pending coordinated replacement; do not baseline it before retirement is verified.

Do not bypass branch protection or deploy these repository images as part of the Android-signing activation. Any future server deployment requires its own compatibility and backup checks.
