# Audit de départ de l’archive fournie

## Composition observée

Le projet livré dans `ronde-des-fruits.zip` comprend une interface React/TypeScript, un serveur Express, Firebase Auth/Firestore/Admin, une PWA, un portefeuille, les fonctions agents/affiliation et l’intégration SasPay.

Fichiers structurants observés : `src/App.tsx`, `server.ts`, `src/components/WalletDrawer.tsx`, `src/components/AgentAdminModal.tsx`, `src/services/walletService.ts`, `server/walletAdmin.ts`, `firestore.rules` et `src/game/constants.ts`.

## Points constatés dans la version initiale

- `src/App.tsx` concentrait l’orchestration de l’interface et du jeu dans un composant très volumineux.
- `server.ts` regroupait de nombreux domaines API dans un seul fichier.
- Le projet conservait un nom de package générique (`react-example`) et une version `0.0.0`.
- Le README et les métadonnées contenaient encore des références au modèle AI Studio/Gemini alors qu’aucun appel Gemini n’était utilisé par les fonctionnalités de l’application.
- Le serveur pouvait renvoyer un résultat de jeu en mode `jouer` sans règlement serveur lorsqu’aucune authentification financière valide n’était présente ; cela rendait la frontière Démo/Argent réel ambiguë.
- Les demandes de partie ne disposaient pas d’un journal de partie complet et d’une idempotence persistante de bout en bout.
- Le code OTP agent était écrit directement dans le document de transaction.
- L’archive ne présentait pas de suite de tests automatisés ni de pipeline CI.
- L’administrateur initial reposait notamment sur une adresse email codée en dur.
- Les règles Firestore refusaient globalement les écritures client, mais la collection de transaction devait être lue via des requêtes filtrées et la documentation de sécurité initiale promettait des contraintes qui n’étaient pas toutes présentes dans les règles réelles.

## Périmètre de cette passe

Cette passe sécurise en priorité le lancement Démo et ferme les mouvements financiers par défaut. Elle ajoute une documentation opérationnelle et corrige les références AI Studio obsolètes. Elle ne prétend pas remplacer la séparation complète de tous les routeurs/services, le ledger comptable complet, les tests, l’audit externe ou les validations réglementaires. Ces chantiers sont consignés dans `RELEASE-GATE.md`.
