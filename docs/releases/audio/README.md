# Dashboard audio release

The dashboard sources in this branch target the GitHub baseline. The production panel also loads a separate voice runtime and uses a different dashboard loader. Keep its loader, integrity metadata and existing voice handling when deploying this change.

`production.patch` records the exact JavaScript changes from build `8f9a310b6b96` to `17fa96c94aee` for the production variant. Use a disposable copy of the earlier build with LF line endings to reproduce the two browser files. Run `git apply --check` on the patch before applying it. The generated dashboard must also match the concatenated source chunks. The patch alone does not update the loader or its integrity metadata.

Run `node backend/tests/inbox-notifications.test.js` to test the branch. Run `node docs/releases/audio/verify.cjs <public-directory>` against the two published production assets and their build identifier. An exact match requires no file replacement. A different build requires review before deployment.

Normal calls request browser noise suppression, echo cancellation and automatic gain. Direct microphone mode and the silent-input retry preserve echo cancellation while bypassing noise suppression and automatic gain.
