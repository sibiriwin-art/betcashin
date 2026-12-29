# AGENTS.md — Guide d'intégration SasPay (BETCASHIN)

Ce fichier combine les règles officielles d'intégration SasPay, la skill SasPay et les conventions de sécurité du projet **BETCASHIN**.

## Sources officielles de vérité

- Index documentation (LLM) : https://docs.saspay.me/llms.txt
- Spécification OpenAPI : https://docs.saspay.me/api-reference/openapi.json
- Skill SasPay : https://docs.saspay.me/ai/skill.md
- Guide AGENTS officiel : https://docs.saspay.me/ai/agents-md.md
- Référence Webhooks : https://docs.saspay.me/api-reference/webhooks.md

N'inventez **jamais** d'endpoint, de champ JSON, de statut ou d'événement webhook absent de la spécification OpenAPI officielle.

---

## Règles impératives SasPay

1. **URLs de base (deux environnements séparés, bases et clés distinctes)** :
   - **Sandbox (`sk_test_...`)** : `https://sandbox-api.saspay.me/api/v1`
   - **Live (`sk_live_...`)** : `https://api.saspay.me/api/v1`
   - `server.ts` sélectionne automatiquement l'URL correspondant au préfixe de `SASPAY_API_KEY` pour éviter les erreurs `401 Clé API invalide`.
2. **Backend uniquement** : toutes les requêtes SasPay passent exclusivement par `server.ts`. Aucun appel direct depuis `src/`.
3. **Secrets & authentification** :
   - Stockez `SASPAY_API_KEY` et `SASPAY_WEBHOOK_SECRET` dans un gestionnaire de secrets ou des variables d'environnement serveur.
   - Ne placez **jamais** de clé API dans le frontend (`VITE_*`), les logs ou Git.
   - En-tête : `Authorization: Bearer sk_test_...` en sandbox/développement (`sandbox-api.saspay.me`), `Authorization: Bearer sk_live_...` en production (`api.saspay.me`).
4. **Montants** :
   - Envoyez toujours des chaînes décimales à 2 décimales (`"2500.00"`), jamais des flottants.
   - Utilisez `formatSasPayAmount(amountXof)` côté serveur. Les soldes Firestore restent en entiers `XOF`.
5. **Idempotence obligatoire (`Idempotency-Key`)** sur :
   - `POST /payments/softpay/`
   - `POST /payouts/initialize/`
   - `POST /wallet-transfers/`
   - `POST /payments/{payment_id}/retry/`
6. **Livraison / crédit joueur** :
   - Ne créditez un portefeuille que lorsque `GET /payments/{payment_id}/verify/` renvoie `status: "SUCCESS"` (ou via un webhook `transaction.success` dûment signé et vérifié).
   - Ne considérez jamais la réponse initiale de `POST /payments/softpay/` (qui démarre en `PENDING`) comme finale.
   - Pour les sessions Checkout (`GET /checkout-sessions/{id}/status/`), vérifiez le paiement sous-jacent via `GET /payments/{transaction_id}/verify/` avant de créditer.
   - Si `checkout_url` est non vide (HTTPS) après un softpay, exposez/ouvrez cette URL pour que le joueur finalise le paiement.
7. **Retraits & whitelist IP** :
   - `POST /payouts/initialize/` nécessite l'IP sortante du serveur whitelistée dans le tableau de bord SasPay (`app.saspay.me`) ; sinon SasPay renvoie `403` avec le code `ip_not_whitelisted`.
   - Schéma OpenAPI de `recipient` : **`{ "msisdn": "..." }` uniquement** (ne pas ajouter `name`).
   - En cas de réponse `409` sur un retrait, ne recréditez pas automatiquement le solde avant d'avoir vérifié le statut via `GET /payouts/{payout_id}/verify/`.
8. **Webhooks (`POST /api/webhooks/saspay`)** :
   - Vérifiez `X-Webhook-Signature` (HMAC-SHA256 hex) et `X-Webhook-Timestamp` sur le payload signé `${timestamp}.${rawBody}` (corps brut).
   - Rejetez tout horodatage absent, invalide ou décalé de plus de `300` secondes.
   - Comparez les signatures en temps constant (`safeEqualStrings`).
   - Traitez uniquement les événements finaux documentés pour les transactions joueur : `transaction.success`, `transaction.failed`, `transaction.cancelled`.
   - Répondez rapidement `200 { "received": true }` pour `webhook.test`. Ne dépendez pas encore de la forme exacte des payloads `settlement.*`.
9. **Gestion des erreurs HTTP** :
   - Gérez `401` (clé absente/invalide/expirée), `403` (dont `ip_not_whitelisted`), `404` (ressource introuvable), `409` (conflit / opération déjà en cours), `422` (validation, `insufficient_balance`, `currency_country_mismatch`, `prepayment_otp_missing`), et `429` (limite de débit).
   - En cas de `429`, espacez les appels et respectez l'en-tête `Retry-After` (transmis par `sendSasPayError` avec `retryAfterSeconds`).

---

## Endpoints OpenAPI utilisés par le projet

| Action | Route backend | Endpoint SasPay | `Idempotency-Key` |
| --- | --- | --- | --- |
| Dépôt Softpay | `POST /api/payments/saspay/deposit` | `POST /payments/softpay/` | Oui |
| Session Checkout | `POST /api/payments/saspay/checkout` | `POST /checkout-sessions/` | Non |
| Vérifier paiement | `GET /api/payments/saspay/payment/:paymentId/verify` | `GET /payments/{payment_id}/verify/` | Non |
| Statut Checkout | `GET /api/payments/saspay/checkout/:sessionId/status` | `GET /checkout-sessions/{id}/status/` | Non |
| Confirmer OTP post-push | `POST /api/payments/saspay/payment/:paymentId/confirm-otp` | `POST /payments/{payment_id}/confirm-otp/` | Non |
| Relancer paiement | `POST /api/payments/saspay/payment/:paymentId/retry` | `POST /payments/{payment_id}/retry/` | Oui |
| Initialiser retrait | `POST /api/payments/saspay/payout` | `POST /payouts/initialize/` | Oui |
| Vérifier retrait | `GET /api/payments/saspay/payout/:payoutId/verify` | `GET /payouts/{payout_id}/verify/` | Non |
| Diagnostic admin | `GET /api/payments/saspay/diagnostics` | `GET /countries/` + `GET /pricing/my-rates/` | Non |
| Transfert inter-wallet (non exposé) | — | `POST /wallet-transfers/` | Oui (si ajouté) |
| Webhook SasPay | `POST /api/webhooks/saspay` | Entrant signé | N/A |

### Champs financiers de référence (OpenAPI)

- Utilisez `net_amount` et `debited_amount` (chaînes décimales) retournés par `GET /payments/{payment_id}/verify/` et `GET /payouts/{payout_id}/verify/`.
- Statuts de transaction OpenAPI : `PENDING`, `SUCCESS`, `FAILED`, `CANCELLED`.
- Catalogue d'événements webhooks officiel :
  `transaction.created`, `transaction.success`, `transaction.failed`, `transaction.cancelled`,
  `settlement.requested`, `settlement.approved`, `settlement.success`, `settlement.failed`, `settlement.cancelled`,
  `wallet_transfer.requested`, `wallet_transfer.completed`, `wallet_transfer.rejected`, `webhook.test`.

---

## Garde-fous projet

- Toutes les mutations de solde joueur, agents, affiliations et retraits sont exécutées côté serveur avec `firebase-admin` dans des transactions Firestore atomiques.
- `firestore.rules` interdit l'accès client à `transactionSecrets/{txId}` (codes OTP agents hachés avec verrouillage après 5 tentatives).
- Les routes `/api/payments/saspay/payment/*`, `/checkout/*` et `/payout/*` exigent l'authentification vérifiée **et** un contrôle de propriété (`assertTransactionAccess`).
- Avant de mettre en production : utilisez une clé `sk_live_...`, `SASPAY_MODE=live`, configurez `SASPAY_WEBHOOK_SECRET`, whitelistez l'IP serveur dans SasPay et déployez uniquement derrière HTTPS.
