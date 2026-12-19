# Minimal host integration example

The review embed accepts a verified deployment profile, a review draft, wallet
read/sign operations, a prepare function, and a submit callback. The host must
not persist or expose a signed payload.

```tsx
import { MierkhatReview } from "@mierkhat/react";

<MierkhatReview
  deployment={verifiedDeployment}
  draft={reviewDraft}
  wallet={{
    identity: walletIdentity,
    sign: walletSign,
  }}
  prepare={prepareReview}
  ledger={readLedger}
  verifyDeployment={verifyDeployment}
  submit={submitSignedTransaction}
  lookup={lookupPublicHash}
/>;
```

## Public pending hash

After signing, `onReceipt` receives a public transaction hash. Hosts may show
that hash and a `/receipt/<hash>` link, but must not store or send the signed
XDR. A lost response may retry with the existing signed attempt only.

## Storage limits

Browser storage is optional and host-side storage must not contain signed
payloads. If local storage is unavailable, continue submission from memory and
preserve the public hash for recovery.
