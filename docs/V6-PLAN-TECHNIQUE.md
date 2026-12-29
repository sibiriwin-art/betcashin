# BETCASHIN V6 — Plan technique de référence

Version : 6.0.0  
Statut : plan d'évolution et garde-fous initiaux — pas une certification ni une mise en production.

## 1. Décisions produit

- Conserver les fonctionnalités et les contrats métier de la V5.
- PWA React + TypeScript + Vite ; backend Express ; Firebase Auth + Firestore.
- SasPay est le seul prestataire de paiement intégré dans cette version.
- Devise comptable : XOF (entiers uniquement, jamais de flottants pour les soldes).
- Identité visuelle : noir et or ; contraste accessible et états d'erreur explicites.
- Mode Démo par défaut. Aucun paiement ni jeu à argent réel ne doit être ouvert par une simple configuration du navigateur.

## 2. État de départ observé dans l'archive

- Interface : `src/App.tsx` et composants Wallet, Admin, Agent, Affiliate, V5Hub.
- API : `server.ts` (très volumineux) ; Firebase Admin dans `server/walletAdmin.ts`.
- Jeu : `server/game/engine.ts` et `src/game/*`.
- Paiement : SasPay dans `server.ts`, avec clés côté serveur et webhook HMAC SHA-256 horodaté.
- Firestore : règles globalement restrictives ; écritures financières côté serveur.
- Tests présents : moteur de jeu uniquement ; pas de couverture d'intégration complète.
- Le rate limiting actuel est en mémoire et n'est pas partagé entre instances.
- Le registre des événements webhook utilise un identifiant généré localement ; la déduplication durable doit être basée sur l'identifiant fournisseur et/ou une référence d'événement stable.

## 3. Architecture cible, migration progressive

Ne pas déplacer tout le code en une seule livraison. Introduire des modules sans changer les URLs ni les contrats JSON existants :

- `server/routes/`: `game.routes.ts`, `wallet.routes.ts`, `payments.routes.ts`, `agents.routes.ts`, `admin.routes.ts`, `affiliate.routes.ts`.
- `server/services/`: `ledger.service.ts`, `idempotency.service.ts`, `game.service.ts`, `audit.service.ts`, `notification.service.ts`.
- `server/providers/saspay/`: `client.ts`, `payments.ts`, `payouts.ts`, `webhook.ts`, `schemas.ts`.
- `server/repositories/`: dépôts Firestore pour utilisateurs, transactions, rounds, agents, paramètres et webhooks.
- `src/features/`: jeu, portefeuille, historique, agent, affiliation, administration.

`server.ts` devient progressivement le point de composition Express : middleware, montage des routeurs et démarrage du serveur. Les anciens composants restent disponibles jusqu'à validation de leur remplacement.

## 4. Modèle financier cible

Toutes les écritures financières passent par le backend et une transaction Firestore atomique.

Collections proposées :

- `walletAccounts/{uid}` : solde disponible, solde réservé, devise, version, timestamps.
- `ledgerEntries/{entryId}` : écriture immuable avec `uid`, `transactionId`, `type`, `direction`, `amountXof`, `balanceBeforeXof`, `balanceAfterXof`, `status`, `createdAt`, `actor`, `source`.
- `transactions/{txId}` : opération métier, montant, frais, statut, propriétaire, référence interne et fournisseur.
- `idempotencyKeys/{scope_key}` : clé, empreinte du payload, état, réponse réutilisable, date d'expiration.
- `gameRounds/{roundId}` : mise, résultat, version des règles, gain, référence d'idempotence et écritures ledger associées.
- `webhookEvents/{provider_event_id}` : event fournisseur, empreinte du corps, statut de traitement, dates, résultat.
- `auditLogs/{logId}` : acteur, rôle, action, cible, avant/après filtrés, IP/UA minimisés et date.

Invariant : aucun solde n'est changé sans écriture ledger correspondante dans la même transaction Firestore. Les entrées ledger sont append-only côté application. Un mouvement doit être traçable de l'intention jusqu'au règlement fournisseur.

## 5. Flux de paiement SasPay

### Dépôt

1. Le client authentifié soumet montant XOF, réseau, pays et numéro au backend.
2. Le backend valide identité, limites, pays/réseau autorisé, format du numéro et idempotency key.
3. Créer l'intention locale `pending` avant l'appel fournisseur.
4. Appeler SasPay depuis le serveur avec clé `sk_test_` en sandbox et `Idempotency-Key` stable pour cette intention.
5. Enregistrer l'identifiant fournisseur et afficher les instructions/checkout au client.
6. Ne jamais créditer sur la seule réponse d'initialisation ni sur la redirection navigateur.
7. Vérifier le webhook signé, l'âge du timestamp (tolérance 300 s), la référence, le montant et XOF ; si nécessaire, relire le statut auprès de SasPay.
8. Créditer une seule fois dans une transaction Firestore et ajouter l'entrée ledger.

### Retrait

1. Authentifier, vérifier l'éligibilité et appliquer limites/anti-fraude.
2. Réserver le montant dans le portefeuille et créer une transaction `pending` atomique.
3. Initier le payout SasPay avec une clé d'idempotence stable.
4. En succès confirmé : capturer la réservation et journaliser les frais.
5. En échec terminal confirmé : libérer la réservation une seule fois.
6. En timeout ou statut inconnu : conserver `pending/unknown`, interroger le statut ; ne jamais recréditer sur une simple erreur réseau.

### Webhook

- Vérifier `X-Webhook-Signature`, `X-Webhook-Timestamp` et le corps brut exact avec HMAC-SHA256 selon la documentation SasPay.
- Refuser timestamp hors tolérance et comparer la signature en temps constant.
- Dédupliquer sur l'ID d'événement fournisseur ; utiliser une transaction Firestore pour marquer traité et régler l'opération.
- Accepter les événements répétés sans double crédit/débit ; conserver les événements inconnus pour diagnostic, sans mouvement financier.
- Les événements `settlement.*` restent en attente d'une validation de leur schéma fournisseur stable ; ne pas les utiliser comme preuve de payout tant que le payload n'est pas validé.

## 6. Idempotence obligatoire

Scopes : création dépôt, payout, spin, approbation agent, transfert affilié, webhook.

Une clé représente une intention logique unique. Même clé + même empreinte => renvoyer le résultat mémorisé ; même clé + payload différent => conflit 409 ; traitement déjà en cours => ne pas lancer une deuxième opération. Le client réutilise la même clé lors des retries réseau d'une même intention.

## 7. Jeu et équité

- Garder `drawSecureTargetSlot` côté serveur pour tout résultat ayant une conséquence financière.
- Le client ne choisit ni cible, ni multiplicateur, ni résultat, ni solde.
- Enregistrer chaque partie réelle dans `gameRounds` et le ledger dans une transaction atomique.
- Versionner les règles, les multiplicateurs et le calcul de gain ; rendre le résultat vérifiable et auditable.
- Le mode Démo reste distinct : portefeuille et récompenses virtuels, aucun transfert vers le solde réel.
- Documenter et faire vérifier indépendamment probabilités/RTP et règles avant toute mise en argent réel.

## 8. Rôles et administration

Remplacer progressivement les exceptions d'email codées en dur par des rôles Firebase Custom Claims attribués depuis une procédure serveur protégée. Rôles cibles : `super_admin`, `finance_admin`, `agent_manager`, `support`, `auditor`, `agent`, `player`. Les contrôles serveur vérifient rôle, état actif et portée de l'action. Toute action sensible crée un audit log.

## 9. Sécurité et disponibilité

- `REAL_MONEY_ENABLED` et `VITE_REAL_MONEY_ENABLED` en mode fail-closed ; le serveur est l'autorité.
- SasPay sandbox par défaut ; clé live interdite dans les environnements de développement et de test.
- Secrets uniquement dans un gestionnaire de secrets de l'hébergeur ; rotation et accès minimum.
- Firebase App Check à déployer progressivement après métriques et tests ; règles Firestore testées avec Emulator Suite.
- Rate limiting distribué (Redis ou équivalent) pour auth, spin, wallet, OTP, admin et webhook ; le webhook conserve une limite distincte adaptée aux retries SasPay.
- Validation stricte des entrées avec schémas ; montants entiers XOF, limites, anti-replay, CSP, CORS/origin et en-têtes de sécurité.
- Sauvegardes planifiées, tests de restauration, alertes erreurs, logs structurés et métriques de paiement.
- IAM restreint pour Firebase Admin : les SDK serveur ne sont pas limités par les règles Firestore ; leur identité doit donc être protégée.

## 10. Design Black Gold

- Fond : anthracite/noir bleuté ; surfaces : charbon ; or réservé aux actions primaires et éléments de valeur.
- États sémantiques distincts : succès, attente, échec, avertissement ; ne pas coder le statut uniquement par la couleur.
- Contrastes WCAG AA, focus clavier visible, zones tactiles adaptées mobile.
- Tokens CSS centralisés ; composants Button, Card, Badge, Modal, Table, StatCard et Toast partagés.
- Conserver les illustrations de fruits, les effets audio et les composants actuels ; revoir leur intégration visuelle sans remplacer la mécanique du jeu.

## 11. Plan d'exécution et critères de sortie

### Phase 0 — sauvegarde et verrouillage
- Versionner l'archive, corriger le mode argent réel fail-closed, vérifier Sandbox, secrets et noms de marque.
- Sortie : tests de configuration, aucune route financière accessible en mode par défaut.

### Phase 1 — fondations financières
- Schéma ledger, comptes, réservations, idempotence et migrations non destructives.
- Sortie : tests concurrence, doubles clics, retries, solde négatif impossible, réconciliation.

### Phase 2 — SasPay
- Isoler le client SasPay, normaliser les réponses, intégrer dépôt/payout, webhook durable et rapprochement.
- Sortie : tests sandbox bout en bout, replay webhook, timeout, statut inconnu, échec et retry.

### Phase 3 — jeu
- Ledger de mise/gain, idempotence spin, historique serveur, versionnement du moteur, limites de jeu.
- Sortie : tests probabilistes, intégrité des écritures, aucun résultat financier décidé côté client.

### Phase 4 — agents, affiliation, admin
- Permissions granulaires, caisse agent, commissions, validation à double contrôle selon seuil, audit et exports.
- Sortie : tests d'accès inter-rôles et traçabilité complète.

### Phase 5 — PWA, UX, observabilité
- Design Black Gold, accessibilité, offline uniquement pour les ressources statiques, push si autorisé, monitoring et CI/CD.
- Sortie : tests mobile, installation PWA, performance, reprise réseau et restauration.

## 12. Migration et retour arrière

- Sauvegarder Firestore et conserver l'archive V5 immuable.
- Ajouter les nouvelles collections sans supprimer/renommer immédiatement les anciennes.
- Déployer les nouvelles règles avec tests Emulator ; utiliser des scripts idempotents pour backfill.
- Comparer ancien solde et nouveau ledger en lecture seule avant bascule.
- Basculer progressivement par feature flags ; conserver la possibilité de désactiver un module sans supprimer ses données.
- Aucun backfill ne doit inventer d'écritures historiques manquantes : les écarts sont mis en quarantaine et rapprochés manuellement.

## 13. Conditions avant argent réel

Le lancement réel reste BLOQUÉ jusqu'à validation des licences/autorisations applicables au territoire et au modèle de jeu, accord marchand écrit SasPay pour cette activité, KYC/âge/AML et géorestriction, règles de jeu responsable, audit indépendant, test d'intrusion, test de charge, procédure de support et rapprochement comptable. Une clé live ou un identifiant de validation technique ne vaut pas autorisation réglementaire.
