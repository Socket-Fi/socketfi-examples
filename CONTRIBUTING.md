# Contributing

Keep each template independently installable. A developer must be able to copy a
template folder, run `npm ci` and start it without this repository's parent folders.

## Changes to an existing template

1. Create a branch and update the relevant template and its README.
2. Keep published SDK versions and a committed, cross-platform npm lockfile.
   Do not introduce `file:`, `link:` or workspace dependencies.
3. Run `npm ci`, `npm test`, `npm run build` and `npm audit --omit=dev` in that folder.
4. Open a pull request and wait for the Node 22/24 checks before merging.

Keep server credentials out of the frontend, preserve network/origin checks and
transaction confirmation rules, and use synthetic fixtures in automated tests.
Never submit payments, deploy accounts or recover signers in CI.

## New templates

Add `<name>/` at the repository root with a README, `.env.example`, `.gitignore`, `package.json`,
cross-platform lockfile and focused tests. Document the stack, required console
settings, commands, capabilities and deployment limitations. Register the folder
in the root README and the CI `template` matrix. Avoid a shared root workspace:
each template should remain useful when copied out on its own.

Use released npm SDKs. SDK/API implementation changes belong in socketfi-sdk;
this repository maintains client applications and their integration documentation.
Changes here and to the historical starter in socketfi-sdk do not automatically
synchronize. Record intentional ports in the PR instead of relying on hidden
cross-repository imports.

Never commit `.env`, `.data`, tokens, passkey assertions, signed transactions,
screenshots containing private information or generated build output.
