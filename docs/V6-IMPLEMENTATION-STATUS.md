# BETCASHIN V6 — État de cette préparation

## Modifications effectivement appliquées

- Nom de package et version : `betcashin@6.0.0` ; nom d'espace de travail Bun synchronisé.
- Branding principal BETCASHIN dans le titre HTML, les métadonnées PWA et les principaux écrans/reçus.
- Feature flag serveur fail-closed : mode argent réel inactif si la variable est absente, false, mal formée ou si la référence d'approbation serveur est absente/trop courte.
- Feature flag client fail-closed : la variable Vite doit être explicitement `true` et ne sert qu'à l'affichage.
- `.env.example` maintient les deux flags financiers à `false` et SasPay en Sandbox.
- Tests unitaires du verrou financier ajoutés.
- Plan technique, plan de migration et notes de sécurité V6 ajoutés.

## Vérification effectuée

- `node --experimental-strip-types --test tests/*.test.ts` : 7 tests réussis.
- Validation JSON de `package.json` : réussie.
- `npm run typecheck` : non validé, car les dépendances ne sont pas installées dans cet environnement (`vite/client` et `vite-plugin-pwa/client` manquants).
- `npm run build` : non exécuté pour la même raison.

## Fonctionnalités encore à développer

Cette archive est une première préparation V6, pas une version finale complète. Le ledger financier, la persistance d'idempotence, le rate limiting distribué, l'extraction des routeurs, les tests SasPay de bout en bout, les permissions Admin granulaires, les nouveaux écrans de rapports et les fonctionnalités serveur de classement/notifications restent à implémenter selon `V6-PLAN-TECHNIQUE.md`.

Ne pas déployer en production ni activer l'argent réel sur la seule base de cette préparation.
