# Migration BETCASHIN V5 vers V6

## Règles de migration

1. Faire une copie de l'archive et un export Firestore avant toute opération.
2. Ne supprimer aucune collection V5 durant la V6.
3. Ajouter les nouveaux champs et collections de façon additive.
4. Exécuter les scripts de migration en mode dry-run, puis avec un rapport de résultats.
5. Garder le mode argent réel désactivé pendant toutes les migrations et tests.

## Changements initiaux de cette branche

- `package.json` : nom de package `betcashin`, version `6.0.0`.
- PWA : nom et description manifestés en BETCASHIN.
- Feature flags : mode argent réel fail-closed ; activation seulement si `REAL_MONEY_ENABLED=true` et référence d'approbation serveur valide.
- `.env.example` : flags de production explicitement à `false`.
- Documentation : plan V6 et étapes de migration.

## Collections à introduire ultérieurement

`walletAccounts`, `ledgerEntries`, `idempotencyKeys`, `webhookEvents` (identité fournisseur), `gameRounds`, `auditLogs`.

## Pré-migration financière

Avant de créer un ledger historique, exporter les soldes utilisateurs et transactions actuels, calculer les écarts, identifier les opérations sans référence fournisseur, les transactions en attente anciennes et les doublons potentiels. Ne pas convertir automatiquement un solde non rapproché en écriture comptable réputée certaine.

## Contrôles après migration

- Nombre d'utilisateurs et soldes inchangés.
- Toutes les anciennes transactions encore consultables.
- Aucune écriture client directe dans les collections financières.
- Toutes les routes financières refusées par défaut.
- Paiements Sandbox sans impact sur des fonds réels.
- Retour arrière testé sur un environnement de préproduction.
