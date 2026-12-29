# RONDEFRUIT — état réel des contrôles de sécurité

Ce document décrit les contrôles présents dans cette archive. Il ne constitue ni une certification, ni un audit indépendant, ni une preuve de conformité réglementaire.

## Contrôles actuellement présents

- Firestore applique un refus global par défaut ; les écritures financières client sont interdites.
- Le profil utilisateur ne peut être modifié côté client que sur des champs de présentation autorisés par les règles.
- Les opérations privilégiées passent par le serveur Firebase Admin.
- Le serveur vérifie les Firebase ID tokens sur les routes protégées et exige un email vérifié pour plusieurs opérations financières.
- Les secrets SasPay sont lus côté serveur depuis les variables d’environnement.
- Le résultat du jeu côté serveur utilise `crypto.randomInt`.
- Le mode argent réel et les routes de mouvement de fonds sont verrouillés par défaut.
- Les OTP agent sont hachés et stockés dans `transactionSecrets`, collection explicitement interdite aux clients, avec expiration prévue à cinq minutes.

## Contrôles qui ne sont pas encore suffisants pour la production

- Pas de limitation distribuée des tentatives OTP ; ajouter un compteur atomique et un verrouillage après erreurs.
- Pas de ledger complet par partie avec mise, gain, résultat, solde avant/après et identifiant idempotent.
- Pas d’idempotence persistante complète de l’endpoint de spin.
- Pas de rate limiting distribué ni de WAF configuré dans le dépôt.
- L’identifiant administrateur historique codé en dur doit être remplacé par une gestion de rôles auditée (custom claims ou registre contrôlé).
- Pas de tests automatisés visibles dans l’archive initiale.
- Pas d’audit indépendant de sécurité ni de test d’intrusion fourni.
- Les contrôles d’âge, KYC/AML, géorestriction, jeu responsable, fiscalité et autorisations locales restent à définir et faire valider.

## Vérifications recommandées

Tester au minimum les tentatives d’accès inter-utilisateurs, la falsification de rôle, les doubles soumissions, les webhooks rejoués, les montants négatifs ou hors limites, les courses concurrentes sur le solde, l’expiration OTP, les accès aux collections privées et le comportement en cas d’indisponibilité Firebase/SasPay.

Voir `docs/RELEASE-GATE.md` avant toute activation financière.
