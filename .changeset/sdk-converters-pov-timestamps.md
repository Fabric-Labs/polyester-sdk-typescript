---
"@polyester/sdk": patch
---

Enforce the wire `int64` upper bound in strict market catalog converters (`decimalPriceToTicks`, `decimalQuantityToScaled`, `decimalQuoteAmountToScaled`), accept signed decimal amounts in display formatters such as `catalog.ledger.formatAmount`, preserve small positive representable shares in `povParticipation`, fix numeric nanosecond and pre-epoch millisecond conversions in timestamp utilities, and align the `completeThrough` JSDoc on statement exports with the Statements guide.
