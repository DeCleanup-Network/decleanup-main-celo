# Cleanup Costs, After Proof — results and implementation

Draft for owner and cofounder. **29 September 2026.** Do not submit on Gardens or write to communities until you agree the three decisions at the end.

Supporting notes (same folder): `round1-review.md`, `fair-amounts.md`, `peer-programs.md`, `programme.md`, `partners.md`, `gardens-texts.md`, `programme-deck.html`.

---

## Part 1 — Results

### What the pool is today

| Fact | Value | Source |
|---|---|---|
| Community | DeCleanup Network, **17 members**, stake **250 cDCU**, **4,250 cDCU** staked | [Community page](https://app.gardens.fund/gardens/42220/0x6068dfc4f2aeca09d8d5845896f3aa76d0fe6960), 29 Sep 2026 |
| Funding pool | Verified Cleanup Fund, **592 USDm** left | [Pool page](https://app.gardens.fund/gardens/42220/0x6068dfc4f2aeca09d8d5845896f3aa76d0fe6960/0x86b5da0cd4c9ec00145bc763e44d12ad9ffb2cbb) |
| Params | Spending limit **30%**, min conviction **10%**, growth **13 days**, max weight **500 cDCU** | Same page |
| Hard machine cap | **177.6 USDm** per proposal (0.30 × 592) | [derived] |
| Already paid | **108 USDm** (Japan 20 + Kenya 88) | Proposals 4 and 6, executed |

### Round 1 scorecard

| # | Title | Status | USDm | Receipts | Verdict |
|---|---|---|---|---|---|
| 1 | Eco Trip 14, Ko Tae Nai | Active, threshold too high | 200 | No | Over spending limit. Do not treat as precedent. |
| 2–3 | Japan solo clones | Cancelled | 20 | No | Noise. Same author as #4. |
| 4 | Japan solo | **Paid 5 Aug** | 20 | No | Amount is the model. Proof was too thin. |
| 5 | Plogging Episode 124, Nsukka | Active, near threshold (52.7 / 62.1 VP) | 159 | No | **Unfair.** ~3.6× Nigerian monthly min wage. Ask them to refile. |
| 6 | Greenpill Kenya, 3 Sundays | **Paid 3 Aug** | 88 | No | ~29/event is the right *shape*. Lunch + speed bumps are off-list. Wallet on portfolio ≠ beneficiary. |

**Five lessons:** write country caps in the pool, not only in chat; no cost photo = no vote; one cleanup, one ask, matching wallet; conviction is not a review committee; modest documented asks already work.

### Fairness check (Nigeria $250)

| Anchor | Monthly USD | $250 is |
|---|---|---|
| Statutory min wage (₦70,000 from 1 May 2024) | ~$44 | **5.6 months** |
| GNI per capita Atlas 2025 ($1,360/year) | ~$113 | **2.2 months** |

A single cleanup must not look like a wage. Typical 10–20 person costs (bags, gloves, water, transport, dump, no boat): **$25–80** in NG/KE/GH, more only with a receipted boat or paid haul.

### What $592 can fund if caps hold

| Average payout | Cleanups | 90-day picture |
|---|---|---|
| $35 | 16 | 8 communities × 2 events |
| $45 | 13 | 6–7 communities × 2 |
| $70 | 8 | islands / Japan heavy |
| $159 | 3 | programme dies |

**Recommended 90-day target:** 6–8 communities, 12–16 cleanups, average paid **$35–55**, 100% receipt or purchase photos.

---

## Part 2 — The programme (what you are implementing)

**Name:** Cleanup Costs, After Proof  
**Rule:** pay real out-of-pocket costs **after** the cleanup is verified on dapp.decleanup.net.

**Who:** local group, repeat organizer, or solo (solo = half cap). First-timers: retro only, no advance. Beneficiary wallet = impact portfolio.

**Path today (minimum steps):**

1. Account on dapp.decleanup.net.
2. Before photo on site → clean → after photo, same angle → submit → one verifier.
3. Photo of receipts **or** of goods bought (price in the caption).
4. One social post (X: @DeCleanupNet + @ETHForTheWorld).
5. Gardens proposal with the template in `gardens-texts.md`.
6. Members support only if the four-point voter check is green. USDm lands in the same wallet.

**Do not add:** essays, PDF packs, KYC under $80.

**After app v2 (Cleanup mode):** place/time/duration automatic, +1 bag, QR for participants. Cost album stays. Evidence levels are [`docs/methodology/v2-proposal.md`](../../methodology/v2-proposal.md). This pot does not use those letters. Pay an **Approved** cleanup that has itemized costs, a matching wallet, and a receipt or purchase photo. Purchase photos without a receipt: only at or below the standard cap, after a spot-check. No cost photos, or not verified: do not pay.

Until Cleanup mode ships, a verified onchain cleanup plus cost photos is enough to pay.

### Caps to publish (USD)

| Country | Standard | Exception (receipted dump/boat) | Community / 30 days |
|---|---|---|---|
| Nigeria, Ghana | 35 | 55 | 70 |
| Kenya | 40 | 60 | 80 |
| Indonesia | 45 | 80 | 90 |
| Thailand mainland / island | 55 / 70 | 90 / 120 | 110 / 140 |
| Japan | 60 | 90 | 120 |
| Other | 40 | 70 | 80 |

Solo = 50% of standard. Advance = max **15 USDm** after one clean paid claim, consumables only. Nobody above the Gardens spending limit (~178 USDm today).

### Cover list

**Yes:** bags, gloves, containers, transport, disposal, small coordinator-time line.  
**No:** salaries, marketing, merch, lunch as the ask, speed bumps, other-app UX, anything not that physical cleanup.

### Voter check (four yeses or no VP)

1. `/impact/` shows **this** cleanup.  
2. Beneficiary = that wallet.  
3. Receipt or purchase photo is visible.  
4. Amount ≤ country line (or exception receipt).

Dirty execute → dispute / Tribunal. Repeat offender → Signal Pool flag.

**Forbidden public words:** CO₂, certified, plastic credits, independently verified.

---

## Part 3 — Implementation

Nothing here changes contracts, verifier APIs, or wallet handlers. Pool text and social process only, plus one optional line of app copy later.

### Decisions before any paste

1. Adopt the country table as the public rule?  
2. Leave proposals **#1 (200)** and **#5 (159)** unsupported, and ask Plogging Nigeria to refile at the Nigeria cap?  
3. Who pastes the English pool description and the Signal — you, cofounder, or both?

If 1 or 2 is “no”, stop and rewrite caps before touching Gardens.

### Week 0 — agree and paste (days 1–7)

- [ ] Cofounder reads `programme-deck.html` (8 screens) or this file.
- [ ] Record the three decisions above.
- [ ] Paste the pool description from `gardens-texts.md` §1 into Verified Cleanup Fund (you or a Council signer — follow whatever edit path Gardens already uses). **Do not create a new funding proposal** for the rule change; it is pool copy + a Signal.
- [ ] Paste the applicant template (`gardens-texts.md` §2) into Telegram / a pinned Gardens comment.
- [ ] Post the Signal (`gardens-texts.md` §3) in [Signal Pool](https://app.gardens.fund/gardens/42220/0x6068dfc4f2aeca09d8d5845896f3aa76d0fe6960/0xad9a2a0e62d5c2b429dbc042a724af5dde21869f).
- [ ] Pin the four-point voter check in Telegram.
- [ ] Do **not** allocate VP to #1 or #5.

### Week 1–2 — reset pilots (days 8–21)

Send only after you agree. Drafts are in `partners.md`. Do not invent new promises.

| Order | Who | Action |
|---|---|---|
| 1 | HEM Japan | Offer Japan cap $60 / solo $30 for extras their 500-yen fee does not cover. `info@hemjapan.com`. |
| 2 | Plogging Nigeria | Honest note: $159 is too high; help refile at $35 / $55 with dump receipt. |
| 3 | ReFi Phangan + Trash Hero Koh Phangan | Island $70, boat $120 with receipt. Kits already exist — pot pays haul, not gloves. |
| 4 | Let’s Do It Ghana, Flipflopi, Greenpill Kenya | New-chapter / rules-refresh invites. Greenpill: next events under the new caps, matching wallet. |

**Name check:** public sources say **Plogging / Ploggathon Nigeria**, not “Pestathon”.

### Week 3–12 — run the pot

- [ ] Pay only Approved cleanups with a receipt, or a purchase photo at or under the standard cap after a spot-check.
- [ ] Keep a public tally: community, country, events, USD paid, grade. Telegram or Signal is enough.
- [ ] If **average payout > $60**, freeze new asks and tighten.
- [ ] Optional light game: season quest “6 communities, 12 B+ cleanups”; monthly best before/after. No new forms.

### App (optional, copy only)

Ask frontend for one line on the cleanup-success screen: *If you want cost recovery, photograph the receipt or what you bought now.*  
Portfolio copy button should produce `https://dapp.decleanup.net/impact/0x…`.

**Do not** change verifier approve/reject, API routes, or transaction code for this programme.

Later (v2): Cleanup mode + show evidence level A–D on the portfolio. Definition: [`docs/methodology/v2-proposal.md`](../../methodology/v2-proposal.md).

### 90-day metrics to watch

| Metric | Target |
|---|---|
| Communities paid | 6–8 |
| Cleanups paid | 12–16 |
| Share with a receipt (not only a purchase photo) | ≥ 80% |
| Average USD / cleanup | $35–55 |
| Communities with a second event | ≥ 3 |
| Cost-photo rate on paid claims | 100% |
| Pilots back (HEM / Plogging / ReFi Phangan) | ≥ 2 |

### What you are not implementing

- Creating or executing Gardens proposals from this folder.
- Changing onchain conviction parameters (unless you later decide 30% is still too loose — that is a separate Council decision).
- KYC, new grant portal, or a committee that replaces conviction.
- Marketplace / Regen Bazaar earnings claims. Gardens pays **documented costs only**.

---

## Paste pack (where to copy from)

| Need | File |
|---|---|
| Pool description, applicant template, Signal, voter pin | `gardens-texts.md` |
| Invite emails / Telegram | `partners.md` |
| Slide walkthrough for cofounder | `programme-deck.html` |
| Wage and cost sources | `fair-amounts.md` |

Council Safe and Tribunal remain 2-of-3 for **parameters and disputes**, not for each $35 claim.
