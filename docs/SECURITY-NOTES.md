# Notes de sécurité — audit initial et corrections

## Corrections apportées dans cette passe

- Mode Démo défini comme mode initial et restauré après rechargement.
- Mode Argent réel grisé dans l’interface tant que le flag Vite est désactivé.
- Refus côté serveur de toute demande de partie en mode réel tant que le verrou n’est pas ouvert.
- Blocage serveur des routes de paiement, cash-in/cash-out agent, opérations admin agents, transferts affiliation et webhook tant que le verrou est fermé.
- En-têtes HTTP de base (`nosniff`, `DENY`, `Referrer-Policy`, `Permissions-Policy`) et masquage `X-Powered-By`.
- OTP de retrait agent non stocké dans le document transaction lisible par le client : hash en collection serveur dédiée, expiration de cinq minutes et suppression après validation.
- Configuration `.env.example` remplacée par une configuration explicite sans Gemini inutile.

## Risques/chantiers restant à traiter

- Ajouter une politique de rate limiting distribuée (Redis ou équivalent) et une protection anti-bot.
- Ajouter une clé d’idempotence persistante pour `/api/game/spin`, avec réponse rejouable et contrainte Firestore.
- Écrire un document ledger par partie dans la même transaction Firestore que le débit/crédit, avec solde avant/après, mise, gain, résultat, mode, RTP/version de règles et référence unique.
- Implémenter compteur de tentatives OTP atomique, verrouillage après erreurs, expiration vérifiée côté serveur et flux de renvoi sécurisé.
- Remplacer l’administrateur codé en dur par Firebase custom claims ou une liste d’accès administrée et auditée.
- Ajouter tests, CI, CSP adaptée, validation des dépendances, analyse statique et tests de règles Firestore.
- Effectuer une revue complète de tous les endpoints et des webhooks avant production.

## Secrets

La clé Web Firebase n’est pas une clé privée. Les secrets privés sont les credentials Firebase Admin, SasPay API key, webhook secret et secrets de signature. Ils doivent rester dans un gestionnaire de secrets.


## Correctif V6 — verrouillage fail-closed

- `REAL_MONEY_ENABLED` n'est actif que si la valeur est explicitement `true` et qu'une référence d'approbation serveur de longueur minimale est configurée.
- `VITE_REAL_MONEY_ENABLED` ne contrôle que l'affichage et reste désactivé par défaut.
- `.env.example` configure les deux flags à `false`.
- Cette référence technique ne remplace ni les licences, ni l'accord marchand SasPay, ni l'audit indépendant.
