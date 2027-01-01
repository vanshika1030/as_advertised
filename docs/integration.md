# Platform integration

[Project overview](../README.md) · [Operator guide](operator-guide.md)

## Connecting one independent provider

This is a loopback integration contract. There is no live Swiggy or Zomato connection. The operator supplies a provider-owned Ed25519 **public** key in PEM format via the `AS_ADVERTISED_DELIVERY_KEY` file path before startup. Keep the private key on the provider side. The first successful registration pins the key. A different key suppresses results and requires an operator-managed migration.

With the key configured, manual order starts are disabled. Send each order to `POST /api/menu/packing` using the signed envelope and headers described below. Sign a payload containing `{type:'as-advertised.packing.v1', dish, listing, photo, code, ordered}`. Use a unique opaque order code per dish (up to 70 characters, case and whitespace insensitive), the current listing and photo hash, and an order timestamp within the past hour. The response includes the check ID, selection, reason and deadline. The merchant can refresh Spot checks to submit a pending photo. A packing request cannot issue a receipt. Delivery events remain separate. Production requires reconciling both streams against the full order ledger.

1. The provider records the immutable dish ID, listing ID and photo hash from `GET /api/menu/diner` at checkout. It maps the branch, dish and size to a stable opaque item ID. It must register **every** eligible delivered dish, independent of kitchen uploads, complaints and refund status.
2. For each purchase and dish, the provider creates a random 32-byte secret encoded as unpadded base64url. Keep this code private. Set `receipt` to the lowercase hex SHA-256 digest of its 43-character UTF-8 representation. Use stable, opaque 64-character lowercase hex identifiers for `purchase`, `buyer` and `item`. Keep buyer identifiers stable across repeat orders and avoid personal data. Use UTC epoch milliseconds for `ordered` and `delivered`.
3. Serialize the fields below as one JSON string. Sign its exact UTF-8 bytes using Ed25519. Send a JSON object with the string `payload` and its unpadded base64url `signature` to `POST /api/menu/deliveries` from the trusted backend within 24 hours. Use `Content-Type: application/json` and omit the browser Origin header. The same purchase and dish can be retried with the same registration facts.

```js
const payload = JSON.stringify({
  type: 'as-advertised.delivered.v1',
  purchase, buyer, item, dish, listing, photo, ordered, delivered, receipt
})
```

4. After registration the platform privately invites the buyer through `/diner#receipt=<code>` or **Rate with receipt**. The browser strips the fragment on opening. Only the digest is stored. A response consumes the code atomically. The code expires seven days after delivery. The merchant catalog exposes aggregate feedback only.

Run `npm test` for the scoring, photo and review checks. Run `npm run test:verification` for a local HTTP test with an ephemeral key and in-memory catalog. It exercises provider registration, signature rejection, receipt binding, duplicate attempts and the first publishable score. It leaves the live menu untouched.

## Before deployment

The two local views share a single computer and lack separate accounts. The SQLite file lives under `%LOCALAPPDATA%/AsAdvertised/menu/catalog.sqlite` on Windows. Set `AS_ADVERTISED_MENU_DIR` to choose another private folder. Anyone who controls the server, database or signing credentials can undermine local results. Treat this as a prototype. The platform must operate the service independently of merchants.

Production needs authenticated buyer sessions bound to the receipt, tenant isolation and photo permissions, secure transport, redacted logs, anti-abuse controls, consent and retention rules, an appeal path, and reconciliation against the complete fulfillment ledger. Bearer codes can be forwarded. Multiple accounts can collude. Provider omissions can hide unfavorable deliveries. Signed events authenticate the sender and supplied fields. They cannot establish what physically arrived. Validate sampling thresholds against independently audited orders before using the rate in rankings or penalties.

## Review desk API

The local API supports a handoff from an existing catalog flow. The host supplies the reference photo keyed to the exact merchant, location, item, and variant. The host owns listing publication. This version runs on loopback and does not connect to delivery providers.

| Endpoint | What it does |
| --- | --- |
| `POST /api/reviews` | Creates a review. Send `item`, `merchant`, optional `catalogId` and `included`, required `draft`, and optional `reference`. Each image has `name` and a Base64 `data` image URL. Supply `supersedes` to revise a change request and reuse its original where available. |
| `GET /api/reviews` or `GET /api/reviews/{id}` | Returns saved status, findings, feedback, and decision. A reviewer opens the case in the desk to run the browser comparison. |
| `GET /api/reviews/{id}/approved-image` | Returns the approved image bytes once a decision exists. |
| `GET /api/reviews/{id}/evidence` | Downloads the decision, findings, and feedback as JSON. |

Desk updates require the record revision and reject stale changes. An approved record identifies which image to publish. Before deployment, run the comparison under the host's authenticated review workflow, supply actor identities, restrict each review to its merchant or catalog team, and apply the host's media retention rules.
