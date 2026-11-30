# Robinhood mainnet and sponsor rails (internal)

Do not paste this file into Gardens comments. This track is not the Celo council release in `council-release.md`.

The app today knows Robinhood **testnet 46630** only. Mainnet is a separate chain. Confirm the chain id and the USDG token address on Robinhood's own docs before anyone hard-codes them. A wrong id or token address sends funds to the wrong place. Do not copy a USDG address from an unverified note.

Do not clone Celo `CDCUToken` or ClaimVault onto this chain as `$cDCU`. Mainnet Robinhood is activity plus a pay rail. Celo stays the Hypercert and `$cDCU` home. Testnet balances are not migrated. Portfolios can show both, labelled.

Contract addresses, RPC, and explorer for mainnet must not reuse the 46630 values. The testnet settle key must not sign mainnet.

## Sponsor records

`/sponsor` must not store a donation from the client's amount and hash alone. Read the transaction on the right chain, check that it sent the expected token to the campaign address, take the amount from the transaction, and reject a hash that was already recorded. That bug is live. Fix it before treating Robinhood Pay totals as real.

Per-rail totals stay separate: cUSD (Celo), USDC (Base), USDG (Robinhood mainnet), and native ETH only when it is actually ETH. Do not add those units into one number. Do not call a donation a credit or evidenced kilograms.

Production "Robinhood" writes mainnet once contracts and the verified USDG address exist. Testnet stays reachable as a labelled demo and as history.
