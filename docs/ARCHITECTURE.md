# Architecture de RONDEFRUIT

## Principes

1. Le client ne décide jamais d’un solde financier.
2. Le mode Démo et le mode Argent réel ont des soldes, endpoints et journaux séparés.
3. Le mode Argent réel est fermé par défaut (`REAL_MONEY_ENABLED=false`).
4. Une requête client ne peut pas forcer l’ouverture du mode réel : le serveur vérifie son propre flag et l’identifiant d’approbation.
5. Les secrets SasPay et Firebase Admin ne sont jamais exposés au bundle navigateur.

## Flux Démo

Le joueur ouvre le jeu sans authentification obligatoire, reçoit un portefeuille fictif local, place ses mises virtuelles et joue. Aucun endpoint de paiement n’est appelé. Le mode Démo ne donne aucun droit de retrait ou de conversion en argent.

## Flux réel après approbation seulement

Client authentifié Firebase → API Express → vérification ID token / email vérifié → validation métier serveur → transaction Firestore atomique → journal comptable → réponse au client. Les paiements externes doivent être confirmés par webhook signé et rapprochés avec la référence fournisseur avant crédit du portefeuille.

## Composants

- React + TypeScript : interface et PWA.
- Express : API, contrôles d’accès et intégration SasPay.
- Firebase Auth : identité.
- Firestore : profils, transactions et registre serveur.
- Firebase Admin : accès privilégié exclusivement côté serveur.

## Découpage cible recommandé

À la prochaine étape, extraire progressivement `server.ts` en routeurs `game`, `wallet`, `payments`, `agents`, `admin`, puis services `gameEngine`, `ledger`, `paymentProvider`, `otp` et `auditLog`. Garder les routes fines et les règles métier testables sans Firebase.
