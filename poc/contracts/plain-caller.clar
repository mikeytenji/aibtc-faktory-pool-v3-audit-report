(define-public (buy-via-contract (sbtc-in uint))
  (contract-call? .faktory-pool-v3 buy .payout-callback-token sbtc-in u0))
