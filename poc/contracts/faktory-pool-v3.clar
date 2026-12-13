(impl-trait 'ST1PQHQKV0RJXZFY1DGX8MNSNYVE3VGZJSRTPGZGM.sip-010-trait.sip-010-trait)
(use-trait ft-trait 'ST1PQHQKV0RJXZFY1DGX8MNSNYVE3VGZJSRTPGZGM.sip-010-trait.sip-010-trait)

(define-constant DEPLOYER tx-sender)
(define-constant SAINT 'SP000000000000000000002Q6VF78)
(define-constant SBTC 'ST1PQHQKV0RJXZFY1DGX8MNSNYVE3VGZJSRTPGZGM.mock-sbtc)
(define-constant SBTC_NAME "sbtc-token")

(define-constant ERR_UNAUTHORIZED (err u403))
(define-constant ERR_TOO_MUCH_SLIPPAGE (err u407))
(define-constant ERR_WRONG_TOKEN (err u408))
(define-constant ERR_ZERO_DEPOSIT (err u409))

(define-constant PRECISION u1000000)
(define-constant LP_REBATE u3000)
(define-constant FAKTORY_FEE u1000)
(define-constant FAKTORY_ADDRESS 'SMH8FRN30ERW1SX26NJTJCKTDR3H27NRJ6W75WQE)

(define-fungible-token lp-sbtc-token)
(define-data-var lp-name (string-ascii 32) "")
(define-data-var lp-symbol (string-ascii 32) "")
(define-data-var token-uri (optional (string-utf8 256)) none)
(define-data-var pool-opened bool false)
(define-data-var gated bool true)

(define-data-var reserve-sbtc uint u0)
(define-data-var reserve-token uint u0)

(define-data-var token-contract principal SAINT)
(define-data-var token-asset (string-ascii 128) "")

(define-private (check-token (token <ft-trait>))
  (ok (asserts! (is-eq (contract-of token) (var-get token-contract)) ERR_WRONG_TOKEN))
)

(define-public (transfer
    (amount uint)
    (sender principal)
    (recipient principal)
    (memo (optional (buff 34)))
  )
  (begin
    (asserts! (is-eq tx-sender sender) ERR_UNAUTHORIZED)
    (try! (ft-transfer? lp-sbtc-token amount sender recipient))
    (match memo
      to-print (print to-print)
      0x0000
    )
    (print {
      type: "transfer-lp",
      sender: sender,
      recipient: recipient,
      amount: amount,
      pool-contract: current-contract,
    })
    (ok true)
  )
)

(define-read-only (get-name)
  (ok (var-get lp-name))
)

(define-read-only (get-symbol)
  (ok (var-get lp-symbol))
)

(define-read-only (get-decimals)
  (ok u6)
)

(define-read-only (get-balance (who principal))
  (ok (ft-get-balance lp-sbtc-token who))
)

(define-read-only (get-total-supply)
  (ok (ft-get-supply lp-sbtc-token))
)

(define-read-only (get-token-uri)
  (ok (var-get token-uri))
)

(define-public (set-token-uri (uri (string-utf8 256)))
  (if (is-eq contract-caller DEPLOYER)
    (ok (var-set token-uri (some uri)))
    ERR_UNAUTHORIZED
  )
)

(define-public (buy
    (token <ft-trait>)
    (sbtc-in uint)
    (min-token-out uint)
  )
  (let (
      (sender tx-sender)
      (q (get-exchange-quote sbtc-in true))
      (token-out (get amount-out q))
      (fee (get fee q))
      (sbtc-to-pool (- sbtc-in fee))
    )
    (try! (check-token token))
    (and (var-get gated) (asserts! (is-approved-caller) ERR_UNAUTHORIZED))
    (asserts! (>= token-out min-token-out) ERR_TOO_MUCH_SLIPPAGE)
    (try! (contract-call? SBTC transfer sbtc-to-pool sender current-contract none))
    (if (> fee u0)
      (try! (contract-call? SBTC transfer fee sender FAKTORY_ADDRESS none))
      true
    )
    (try! (as-contract?
      ((with-ft (var-get token-contract) (var-get token-asset) token-out))
      (try! (contract-call? token transfer token-out current-contract sender none))
    ))
    (var-set reserve-sbtc (+ (var-get reserve-sbtc) sbtc-to-pool))
    (var-set reserve-token (- (var-get reserve-token) token-out))
    (print {
      type: "buy",
      sender: sender,
      sbtc-in: sbtc-in,
      fee: fee,
      token-out: token-out,
      min-token-out: min-token-out,
      reserves: (get-reserves-quote),
      pool-contract: current-contract,
    })
    (ok {
      amount-in: sbtc-in,
      in-after-rebate: (get in-after-rebate q),
      amount-out: token-out,
      fee: fee,
    })
  )
)

(define-public (sell
    (token <ft-trait>)
    (token-in uint)
    (min-sbtc-out uint)
  )
  (let (
      (sender tx-sender)
      (q (get-exchange-quote token-in false))
      (sbtc-from-pool (get amount-out q))
      (fee (get fee q))
      (sbtc-out (- sbtc-from-pool fee))
    )
    (try! (check-token token))
    (and (var-get gated) (asserts! (is-approved-caller) ERR_UNAUTHORIZED))
    (asserts! (>= sbtc-out min-sbtc-out) ERR_TOO_MUCH_SLIPPAGE)
    (try! (contract-call? token transfer token-in sender current-contract none))
    (try! (as-contract? ((with-ft SBTC SBTC_NAME sbtc-from-pool))
      (try! (contract-call? SBTC transfer sbtc-out current-contract sender none))
      (if (> fee u0)
        (try! (contract-call? SBTC transfer fee current-contract FAKTORY_ADDRESS none))
        true
      )))
    (var-set reserve-token (+ (var-get reserve-token) token-in))
    (var-set reserve-sbtc (- (var-get reserve-sbtc) sbtc-from-pool))
    (print {
      type: "sell",
      sender: sender,
      token-in: token-in,
      sbtc-out: sbtc-out,
      fee: fee,
      min-sbtc-out: min-sbtc-out,
      reserves: (get-reserves-quote),
      pool-contract: current-contract,
    })
    (ok {
      amount-in: token-in,
      in-after-rebate: (get in-after-rebate q),
      amount-out: sbtc-out,
      fee: fee,
    })
  )
)

(define-public (add-liquidity
    (token <ft-trait>)
    (lp uint)
    (max-sbtc uint)
    (max-token uint)
  )
  (let (
      (sender tx-sender)
      (q (get-liquidity-quote-ceil lp))
      (sbtc (get sbtc q))
      (token-amt (get token q))
    )
    (try! (check-token token))
    (asserts! (var-get pool-opened) ERR_UNAUTHORIZED)
    (asserts! (<= sbtc max-sbtc) ERR_TOO_MUCH_SLIPPAGE)
    (asserts! (<= token-amt max-token) ERR_TOO_MUCH_SLIPPAGE)

    (asserts! (and (> sbtc u0) (> token-amt u0)) ERR_ZERO_DEPOSIT)
    (try! (contract-call? SBTC transfer sbtc sender current-contract none))
    (try! (contract-call? token transfer token-amt sender current-contract none))
    (try! (ft-mint? lp-sbtc-token lp sender))
    (var-set reserve-sbtc (+ (var-get reserve-sbtc) sbtc))
    (var-set reserve-token (+ (var-get reserve-token) token-amt))
    (print {
      type: "add-liquidity",
      sender: sender,
      sbtc: sbtc,
      token: token-amt,
      lp: lp,
      reserves: (get-reserves-quote),
      pool-contract: current-contract,
    })
    (ok q)
  )
)

(define-public (remove-liquidity
    (token <ft-trait>)
    (lp uint)
    (min-sbtc uint)
    (min-token uint)
  )
  (let (
      (sender tx-sender)
      (q (get-liquidity-quote-floor lp))
      (sbtc (get sbtc q))
      (token-amt (get token q))
    )
    (try! (check-token token))
    (asserts! (>= sbtc min-sbtc) ERR_TOO_MUCH_SLIPPAGE)
    (asserts! (>= token-amt min-token) ERR_TOO_MUCH_SLIPPAGE)
    (try! (ft-burn? lp-sbtc-token lp sender))
    (try! (as-contract?
      (
        (with-ft SBTC SBTC_NAME sbtc)
        (with-ft (var-get token-contract) (var-get token-asset) token-amt)
      )
      (if (> sbtc u0)
        (try! (contract-call? SBTC transfer sbtc current-contract sender none))
        true
      )
      (if (> token-amt u0)
        (try! (contract-call? token transfer token-amt current-contract sender none))
        true
      )))
    (var-set reserve-sbtc (- (var-get reserve-sbtc) sbtc))
    (var-set reserve-token (- (var-get reserve-token) token-amt))
    (print {
      type: "remove-liquidity",
      sender: sender,
      sbtc: sbtc,
      token: token-amt,
      lp: lp,
      reserves: (get-reserves-quote),
      pool-contract: current-contract,
    })
    (ok q)
  )
)

(define-read-only (get-exchange-quote
    (amount-in uint)
    (is-buy bool)
  )
  (let (
      (reserve-in (if is-buy
        (var-get reserve-sbtc)
        (var-get reserve-token)
      ))
      (reserve-out (if is-buy
        (var-get reserve-token)
        (var-get reserve-sbtc)
      ))
      (fee-in (if is-buy
        (/ (* amount-in FAKTORY_FEE) PRECISION)
        u0
      ))
      (in-after-rebate (/ (* (- amount-in fee-in) (- PRECISION LP_REBATE)) PRECISION))
      (amount-out (/ (* in-after-rebate reserve-out) (+ reserve-in in-after-rebate)))
      (fee-out (if is-buy
        u0
        (/ (* amount-out FAKTORY_FEE) PRECISION)
      ))
    )
    {
      in-after-rebate: in-after-rebate,
      amount-out: amount-out,
      fee: (+ fee-in fee-out),
    }
  )
)

(define-read-only (get-liquidity-quote-floor (lp uint))
  (let ((supply (ft-get-supply lp-sbtc-token)))
    {
      sbtc: (if (> supply u0)
        (/ (* lp (var-get reserve-sbtc)) supply)
        lp
      ),
      token: (if (> supply u0)
        (/ (* lp (var-get reserve-token)) supply)
        lp
      ),
      lp: lp,
    }
  )
)

(define-read-only (get-liquidity-quote-ceil (lp uint))
  (let ((supply (ft-get-supply lp-sbtc-token)))
    {
      sbtc: (if (> supply u0)
        (/ (+ (* lp (var-get reserve-sbtc)) (- supply u1)) supply)
        lp
      ),
      token: (if (> supply u0)
        (/ (+ (* lp (var-get reserve-token)) (- supply u1)) supply)
        lp
      ),
      lp: lp,
    }
  )
)

(define-read-only (get-reserves-quote)
  {
    sbtc: (var-get reserve-sbtc),
    token: (var-get reserve-token),
    lp-supply: (ft-get-supply lp-sbtc-token),
  }
)

(define-public (initialize-pool
    (token <ft-trait>)
    (asset (string-ascii 128))
    (seed uint)
    (extra-token uint)
    (name (string-ascii 32))
    (symbol (string-ascii 32))
  )
  (begin
    (asserts! (is-eq contract-caller DEPLOYER) ERR_UNAUTHORIZED)

    (asserts! (not (var-get pool-opened)) ERR_UNAUTHORIZED)
    (var-set pool-opened true)
    (var-set token-contract (contract-of token))
    (var-set token-asset asset)
    (var-set lp-name name)
    (var-set lp-symbol symbol)
    (try! (add-liquidity token seed seed seed))

    (try! (ft-transfer? lp-sbtc-token seed tx-sender SAINT))
    (try! (contract-call? token transfer extra-token contract-caller current-contract
      none
    ))

    (var-set reserve-token (+ (var-get reserve-token) extra-token))
    (map-set approved-callers
      'SPV9K21TBFAK4KNRJXF5DFP8N7W46G4V9RCJDC22.fakfun-core-v3 true
    )
    (print {
      type: "initialize-pool",
      sender: tx-sender,
      sbtc-contract: SBTC,
      token-contract: (contract-of token),
      token-asset: asset,
      seed: seed,
      extra-token: extra-token,
      lp-locked: seed,
      reserves: (get-reserves-quote),
      pool-contract: current-contract,
    })
    (ok true)
  )
)

(define-map approved-callers
  principal
  bool
)

(define-public (approve-caller (caller principal))
  (begin
    (asserts! (is-eq contract-caller DEPLOYER) ERR_UNAUTHORIZED)
    (ok (map-set approved-callers caller true))
  )
)

(define-public (revoke-caller (caller principal))
  (begin
    (asserts! (is-eq contract-caller DEPLOYER) ERR_UNAUTHORIZED)
    (ok (map-set approved-callers caller false))
  )
)

(define-private (is-approved-caller)
  (or
    (is-eq tx-sender contract-caller)
    (default-to false (map-get? approved-callers contract-caller))
  )
)

(define-public (set-gated (enabled bool))
  (begin
    (asserts! (is-eq contract-caller DEPLOYER) ERR_UNAUTHORIZED)
    (ok (var-set gated enabled))
  )
)

(define-read-only (is-gated)
  (var-get gated)
)
