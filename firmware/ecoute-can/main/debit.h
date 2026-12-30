// Recherche du débit du bus CAN, uniquement en écoute.
#pragma once
#include <stdint.h>

typedef enum { DEBIT_ATTENDRE, DEBIT_BON, DEBIT_SUIVANT } debit_avis_t;

// trames : trames valides reçues à ce débit ; erreurs : erreurs de bus ; ms : durée de l'essai
debit_avis_t debit_avis(uint32_t trames, uint32_t erreurs, uint32_t ms);
