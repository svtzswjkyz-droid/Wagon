// Lecture des trames NMEA du GPS (RMC et GGA). Code sans dépendance, testé sur PC (tests/).
#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

typedef struct {
    int64_t us;          // horloge de la carte à la première trame de cette position
    char utc[16];        // hhmmss.sss
    char date[8];        // jjmmaa
    bool valide;
    double lat, lon;     // degrés décimaux
    int qualite;         // champ « fix » de GGA, -1 si GGA absent
    int satellites;      // -1 si inconnu
    float hdop;          // -1 si inconnu
    float kmh;           // -1 si inconnu
    float cap;           // -1 si inconnu
} position_t;

typedef struct {
    char buf[128];
    size_t n;
    position_t p;
    bool a_rmc, a_gga;
    bool sortie;         // position déjà sortie pour cette heure
    uint32_t trames_ok;  // trames au contrôle correct, tous types confondus
} nmea_t;

// Avale un octet. Renvoie true quand une position complète est prête dans *out.
bool nmea_octet(nmea_t *g, char c, int64_t us, position_t *out);
