// Essais sur PC : gcc -Wall -I main tests/test_hote.c main/nmea.c main/debit.c -lm -o /tmp/t && /tmp/t
#include <assert.h>
#include <math.h>
#include <stdio.h>
#include <string.h>
#include "debit.h"
#include "nmea.h"

static nmea_t g;
static position_t p;
static int envoyer(const char *corps, int64_t us, int abime) {
    char t[200]; unsigned char x = 0; int n = 0;
    for (const char *c = corps; *c; c++) x ^= *c;
    sprintf(t, "$%s*%02X\r\n", corps, (unsigned char)(x ^ abime));
    for (char *c = t; *c; c++) n += nmea_octet(&g, *c, us, &p);
    return n;
}
int main(void) {
    // Position complète, dans les deux ordres
    assert(envoyer("GNRMC,101112.00,A,4913.5000,N,00003.0000,W,2.0,90.5,301226,,,A", 5, 0) == 0);
    assert(envoyer("GNGSA,A,3,01,02,,,,,,,,,,,1.5,0.9,1.2", 6, 0) == 0);
    assert(envoyer("GNGGA,101112.00,4913.5000,N,00003.0000,W,1,09,0.9,50,M,47,M,,", 7, 0) == 1);
    assert(p.us == 5 && p.valide && fabs(p.lat - 49.225) < 1e-9 && fabs(p.lon + 0.05) < 1e-9);
    assert(p.satellites == 9 && fabs(p.kmh - 3.704) < 1e-3 && fabs(p.cap - 90.5) < 1e-3 && !strcmp(p.date, "301226"));
    assert(envoyer("GNGGA,101113.00,4913.5000,N,00003.0000,E,1,09,0.9,50,M,47,M,,", 8, 0) == 0);
    assert(envoyer("GNRMC,101113.00,A,4913.5000,N,00003.0000,E,,,301226,,,A", 9, 0) == 1);
    assert(p.lon > 0 && p.kmh < 0);
    // Contrôle faux : ignoré
    uint32_t ok = g.trames_ok;
    assert(envoyer("GNGGA,101114.00,4913.5000,N,00003.0000,E,1,09,0.9,50,M,47,M,,", 10, 1) == 0 && g.trames_ok == ok);
    // Un seul type de trame : la position sort à la suivante
    assert(envoyer("GNRMC,101115.00,A,4913.5000,N,00003.0000,E,1,2,301226,,,A", 11, 0) == 0);
    assert(envoyer("GNRMC,101116.00,A,4914.0000,N,00003.0000,E,1,2,301226,,,A", 12, 0) == 1);
    assert(p.us == 11 && fabs(p.lat - 49.225) < 1e-9);
    // GPS sans position : champs vides
    memset(&g, 0, sizeof g);
    int n = 0;
    for (int i = 0; i < 3; i++) { n += envoyer("GNRMC,,V,,,,,,,,,,N", 20, 0); n += envoyer("GNGGA,,,,,,0,00,99.99,,,,,,", 21, 0); }
    assert(n >= 2 && !p.valide && p.qualite == 0);
    // Trame trop longue, octets au hasard : pas de plantage
    for (int i = 0; i < 100000; i++) nmea_octet(&g, (char)(i * 7919 >> 3), i, &p);
    // Débit
    assert(debit_avis(3, 1, 100) == DEBIT_BON);
    assert(debit_avis(0, 5, 10) == DEBIT_SUIVANT);
    assert(debit_avis(0, 0, 3000) == DEBIT_ATTENDRE);
    assert(debit_avis(0, 0, 4000) == DEBIT_SUIVANT);
    assert(debit_avis(1, 0, 9000) == DEBIT_ATTENDRE);   // bus lent, une trame toutes les 3 s
    assert(debit_avis(3, 0, 9000) == DEBIT_BON);
    assert(debit_avis(3, 40, 1000) == DEBIT_ATTENDRE);
    assert(debit_avis(3, 40, 15000) == DEBIT_SUIVANT);
    puts("tests hôte : OK");
}
