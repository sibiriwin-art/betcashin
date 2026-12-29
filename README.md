# BETCASHIN V6 — Plateforme PWA

Application web/PWA de jeu à 24 cases, construite avec React 19, TypeScript, Vite, Express et Firebase.

## Fonctionnalités V5 livrées dans cette archive

- Centre V5 accessible depuis l'en-tête : quatre univers visuels (Tropical Gold, Classic Fruits, Royal Gems, Sunset Party).
- Préférences de musique/effets et préférence de notifications conservées localement ; le son est relié au réglage audio global. Les notifications push ne sont pas encore connectées à un service serveur.
- Missions Démo avec progression et récompenses en crédits virtuels, réclamables une seule fois par mission sur cet appareil.
- Profil Démo personnalisable (pseudo) et statistiques de session.
- Classement personnel local et défi tournoi Démo local. Ils ne prétendent pas être un classement mondial ou une compétition multijoueur.
- Aperçu d'administration réservé au rôle administrateur, avec indicateurs Démo et rappels de sécurité. Les probabilités ne sont pas modifiables depuis le navigateur.
- Les images de fruits, musique procédurale originale, effets sonores, Jackpot Démo progressif et bonus quotidien de la V4 sont conservés.
- L'affiliation et les outils agent existants restent présents ; leurs opérations financières demeurent protégées par les contrôles serveur.

Les choix de machine, pseudo, missions réclamées et préférences du Centre V5 sont enregistrés localement sur l'appareil. Les récompenses de mission créditent uniquement le solde Démo.

## État de sécurité actuel

- Le mode **Démo** est le mode par défaut et utilise des crédits virtuels locaux.
- Le mode **Argent réel** est verrouillé par défaut côté interface **et** côté serveur. Il exige `REAL_MONEY_ENABLED=true` ET une référence `REAL_MONEY_APPROVAL_ID` valide ; une variable absente ou vide laisse le mode Démo actif.
- Les dépôts, retraits, opérations agents, transferts d’affiliation et webhooks SasPay sont bloqués tant que `REAL_MONEY_ENABLED` n’est pas explicitement activé avec un identifiant d’approbation.
- Le verrouillage applicatif ne constitue pas une autorisation réglementaire. Ne pas activer le mode réel avant la validation juridique, réglementaire, du prestataire, de la sécurité et des procédures opérationnelles.
- Les OTP de retrait agent sont hachés et isolés dans `transactionSecrets`, une collection interdite aux clients par défaut dans les règles Firestore. Expiration de cinq minutes.

## Prérequis

- Node.js 22+ recommandé
- npm 10+
- Projet Firebase configuré si les fonctions d’authentification/portefeuille sont utilisées

## Installation

```bash
cp .env.example .env
npm install
npm run dev
```

L’application est servie par Express en développement. Vite fournit le client React.

## Contrôles

```bash
npm run typecheck
npm run build
```

## Variables sensibles

Ne jamais committer `.env`, les clés SasPay, les clés privées Firebase Admin, les jetons OAuth ou les identifiants de service. La configuration Firebase Web contient une clé d’API publique par conception : restreindre son usage par domaines/API et s’appuyer sur les règles Firestore.

## Architecture cible

- `src/` : interface, composants, logique d’affichage et services client
- `server.ts` : API Express, vérification Firebase ID token, règles métier serveur
- `server/` : accès Firebase Admin et opérations financières serveur
- `firestore.rules` : accès client en refus par défaut, opérations financières server-only
- `docs/` : architecture, sécurité, procédure de mise en service

## Limites V5 à finaliser pour une plateforme multi-joueurs

Le classement mondial, les tournois entre joueurs, les notifications push, les missions synchronisées entre appareils, les réglages de campagnes, les outils complets d'administration des agents et la modération nécessitent des API authentifiées, une base de données, des règles d'accès et des tests serveur supplémentaires. Les écrans locaux V5 ne doivent pas être présentés comme ces services backend.

## Limites connues avant mise en production

La refonte de cette archive ne vaut pas audit indépendant ni certification. Le ledger de partie, l’idempotence complète du spin, les tests automatisés, le rate limiting distribué, l’observabilité, la conformité locale (jeu, paiements, âge, KYC/AML, fiscalité et protection des joueurs) et les essais de bout en bout restent des chantiers de validation avant toute ouverture financière. Voir `docs/RELEASE-GATE.md`.

## Tests automatisés

Le moteur de tirage dispose de tests Node natifs :

```bash
npm test
```

Le script `npm run check` exécute les tests, le contrôle TypeScript puis le build de production. Node.js 22.6+ est requis pour l’exécution des tests TypeScript via `--experimental-strip-types`.
