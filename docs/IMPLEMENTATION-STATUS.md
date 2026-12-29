# État de livraison — RONDEFRUIT

Date : 28 décembre 2026

## Inclus dans cette archive

- Verrouillage du mode argent réel côté client et côté API par défaut.
- Mode démo par défaut.
- Garde serveur des routes de paiement, agent, affiliation et webhook.
- OTP agent haché et conservé dans `transactionSecrets`.
- Moteur de tirage isolé dans `server/game/engine.ts`.
- Tests natifs Node couvrant les 24 positions et la validité des indices tirés.
- Documentation d’architecture, audit initial, sécurité et conditions de déblocage.

## Résultats vérifiés dans l’environnement de livraison

- `npm test` : 2 tests réussis.
- JSON `package.json` : valide.
- `npm install` : non terminé dans le délai disponible.
- `npm run typecheck` et `npm run build` : non exécutés, dépendances non installées.

## Limites non résolues

Cette livraison ne doit pas être considérée comme une refonte intégrale ni une certification de sécurité. `server.ts`, `src/App.tsx` et plusieurs composants d’interface restent volumineux et doivent encore être découpés sans modifier les contrats métier. Le journal comptable détaillé des parties, l’idempotence du spin, le rate limiting distribué, la CI et les tests d’intégration restent à réaliser.

Le mode argent réel doit rester désactivé jusqu'à validation juridique/réglementaire locale, validation du prestataire, audit indépendant et tests de sécurité. La présence d'un identifiant `REAL_MONEY_APPROVAL_ID` ne constitue pas une preuve d'autorisation.

## Mise à jour visuelle et audio — 28 décembre 2026

- Création de six illustrations originales de fruits et intégration en WebP dans `public/fruits/`.
- Piste de 24 cases mise à jour pour afficher les illustrations des six symboles.
- Symboles du jeu harmonisés : fraise, citron, orange, pastèque, raisin et ananas.
- Ajout d'une boucle musicale d'arcade procédurale originale, activée après interaction de l'utilisateur et arrêtée lorsque le son est coupé.
- Les effets sonores de lancement, déplacement et résultat restent générés par Web Audio ; aucun fichier musical commercial ou protégé n'est embarqué.
- Test ajouté pour vérifier la présence des six ressources graphiques.


## V5 — Centre de jeu et fonctionnalités Démo

- Centre V5 ajouté à l'interface : sélection de quatre univers, préférences audio/notifications locales, profil joueur, missions Démo avec crédits virtuels, classement personnel, défi Démo local et aperçu admin réservé au rôle administrateur.
- Les missions et réglages du Centre V5 sont stockés dans le navigateur. Les crédits gagnés restent dans le portefeuille Démo.
- Le réglage audio du Centre V5 commande le volume audio du jeu ; le thème choisi applique un accent graphique.
- Les écrans de classement/tournoi sont explicitement locaux : aucun classement mondial, matchmaking, tournoi multijoueur ou push notification serveur n'est implémenté dans cette livraison.
- Aucun réglage de hasard ni paiement réel n'est exposé au panneau client. Les contrôles financiers côté serveur de la V4 sont conservés.
- `npm test` : 3 tests réussis dans l'environnement actuel. Transpilation syntaxique TypeScript/TSX : réussie.
- Installation des dépendances interrompue par délai réseau ; `npm run typecheck` et `npm run build` n'ont donc pas pu être exécutés. Une validation complète avec `npm install`, `npm run check` et une configuration Firebase de déploiement reste nécessaire.
