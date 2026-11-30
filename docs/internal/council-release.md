# Council release (internal)

Do not paste this file into Gardens comments.

Live Celo `Submission`, `DCURewardManager`, `ImpactProductNFT`, `ClaimVault`, and `CDCUToken` are not upgradeable proxies. New verification rules need new addresses. Storage on the live `Submission` cannot grow `proofLevel`, a reject reason, or a participant list.

## Do not do

- Redeploy `CDCUToken` or change who may mint it. `claimVault` is set once. `MAX_SUPPLY` stays 10,000,000.
- Point `CDCUToken` at a new vault. If the vault must change, that is a new token, which this release rejects. Hardening the current vault is signer and owner operations.
- Put the ClaimVault signer key in the app, a mini app, or a CI log.
- Let the photo model or verifier flags call `approve()`.
- Burn or remap `$cDCU` already in wallets.
- Treat Robinhood or Base as a second `$cDCU` or Hypercert source of truth.

## Keep ClaimVault v1 for minting

New accrual goes in SubmissionV2 and a reward manager v2. The signer adds v1 historical points and v2 points. Preferred claim path stays the current vault.

One tagged release, then a council Safe attestation of `{ git tag, IPFS CID, registry address, chainId 42220 }`. Test on Celo Sepolia first.

SubmissionV2, when that release is cut, carries the same photo hashes, GPS, and timestamp, plus proof level, evidence CID, bag photo hash, participants (organiser first), reject with a reason hash, one appeal, a second review for level D, pause on intake, and a void flag that does not touch `$cDCU`. Admin is the council Safe, not a laptop deployer. Reward amounts move only through a timelock. No mainnet test-eligibility setter.

## Ops on the current contracts (before that release)

1. Move `authorizedSigner` toward a 2-of-3 Safe, or a keeper that can only sign, with the Safe as owner. Document rotation.
2. Move owners of Submission, DCURewardManager, ImpactProductNFT, and ClaimVault to the council Safe. Also move `DEFAULT_ADMIN_ROLE` and `ADMIN_ROLE` on Submission off the deployer, then renounce them. Check ImpactProductNFT the same way.
3. A timelock can own **DCURewardManager** only (it delays every owner call, including emergencies). Leave ClaimVault owned by the Safe directly so a leaked signer can be replaced without waiting.
4. There is no pause on live Submission. A frontend flag is the only intake freeze until v2.
5. `CDCUToken.setClaimVault` has no `onlyOwner` until the first set. Harmless on mainnet because it is already set. Fix that before any new test token. Check whether `RDCUToken` has the same shape.
6. `TOKEN_SPEC` says one nonce per user. `ClaimVault` uses a global nonce map. Pick one in v2 claim code and document it.
7. Keep refusing claim amounts above the points cap. Recipient binding is already done. Keep a server record of issued tranches so a second signature cannot mint twice.
8. Public write routes (verifier apply, session drafts, appeal) get Turnstile and Upstash, as in `docs/PRE_LAUNCH_SECURITY_MANUAL.md`.
9. Round coordinates to about 100 m before the app writes them on-chain. The contract stores latitude and longitude in public storage. The public API must not add a second full-precision leak or unlabelled kilogram totals.

Already in place and must not regress: server-only claim signer, rate limits, no claim key in the client, Supabase RLS on auth tables, ML does not approve on-chain, VPS hardening, diagnostics gated in production.
