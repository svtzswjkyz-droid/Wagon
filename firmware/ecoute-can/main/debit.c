#include "debit.h"

// À un mauvais débit, chaque trame du bus donne au moins une erreur et aucune trame valide
// (contrôle CRC). Une ou deux erreurs restent possibles au bon débit : l'écoute peut démarrer
// au milieu d'une trame.
debit_avis_t debit_avis(uint32_t trames, uint32_t erreurs, uint32_t ms) {
    if (trames >= 3 && erreurs <= 2 + trames / 20) return DEBIT_BON;
    if (trames == 0 && erreurs >= 5) return DEBIT_SUIVANT;
    if (trames == 0 && ms >= 4000) return DEBIT_SUIVANT;   // rien vu, ou presque
    if (ms >= 15000) return DEBIT_SUIVANT;                 // quelques trames, mais trop peu ou trop d'erreurs
    return DEBIT_ATTENDRE;
}
