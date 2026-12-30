#include "nmea.h"
#include <math.h>
#include <stdlib.h>
#include <string.h>

static int hexa(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    return -1;
}

static bool controle_ok(const char *s, size_t n) {
    if (n < 9 || s[0] != '$' || s[n - 3] != '*') return false;
    uint8_t x = 0;
    for (size_t i = 1; i < n - 3; i++) x ^= (uint8_t)s[i];
    int h = hexa(s[n - 2]), l = hexa(s[n - 1]);
    return h >= 0 && l >= 0 && x == (h << 4 | l);
}

// ddmm.mmmm (ou dddmm.mmmm) vers degrés décimaux
static double degres(const char *v, const char *sens) {
    double x = atof(v), d = floor(x / 100);
    double r = d + (x - d * 100) / 60;
    return (*sens == 'S' || *sens == 'W') ? -r : r;
}

static void copie(char *dst, size_t taille, const char *src) {
    strncpy(dst, src, taille - 1);
    dst[taille - 1] = 0;
}

static void remise_a_zero(nmea_t *g, const char *utc, int64_t us) {
    memset(&g->p, 0, sizeof g->p);
    g->p.us = us;
    copie(g->p.utc, sizeof g->p.utc, utc);
    g->p.qualite = g->p.satellites = -1;
    g->p.hdop = g->p.kmh = g->p.cap = -1;
    g->a_rmc = g->a_gga = g->sortie = false;
}

static bool trame(nmea_t *g, int64_t us, position_t *out) {
    char *f[24];
    int nf = 0;
    g->buf[g->n - 3] = 0;                       // enlève *XX
    for (char *p = g->buf; p && nf < 24;) {     // découpe aux virgules, champs vides compris
        f[nf++] = p;
        p = strchr(p, ',');
        if (p) *p++ = 0;
    }
    if (strlen(f[0]) != 6) return false;
    const char *type = f[0] + 3;
    bool rmc = !strcmp(type, "RMC") && nf >= 10, gga = !strcmp(type, "GGA") && nf >= 9;
    if (!rmc && !gga) return false;

    bool pret = false;
    bool nouvelle = strcmp(g->p.utc, f[1]) != 0 || (rmc && g->a_rmc) || (gga && g->a_gga);
    if (nouvelle) {
        // Le GPS n'envoie qu'un des deux types : la position précédente sort maintenant
        if ((g->a_rmc || g->a_gga) && !g->sortie) { *out = g->p; pret = true; }
        remise_a_zero(g, f[1], us);
    }
    position_t *p = &g->p;
    if (rmc) {
        g->a_rmc = true;
        copie(p->date, sizeof p->date, f[9]);
        if (f[2][0] == 'A' && f[3][0] && f[5][0]) {
            p->valide = true;
            p->lat = degres(f[3], f[4]);
            p->lon = degres(f[5], f[6]);
        }
        if (f[7][0]) p->kmh = (float)(atof(f[7]) * 1.852);
        if (f[8][0]) p->cap = (float)atof(f[8]);
    } else {
        g->a_gga = true;
        p->qualite = atoi(f[6]);
        if (f[7][0]) p->satellites = atoi(f[7]);
        if (f[8][0]) p->hdop = (float)atof(f[8]);
        if (p->qualite > 0 && f[2][0] && f[4][0]) {
            p->valide = true;
            p->lat = degres(f[2], f[3]);
            p->lon = degres(f[4], f[5]);
        }
    }
    if (g->a_rmc && g->a_gga && !g->sortie && !pret) {
        *out = *p;
        g->sortie = true;
        pret = true;
    }
    return pret;
}

bool nmea_octet(nmea_t *g, char c, int64_t us, position_t *out) {
    if (c == '$') { g->n = 0; g->buf[g->n++] = c; return false; }
    if (c == '\r' || c == '\n') {
        bool ok = g->n && controle_ok(g->buf, g->n), pret = false;
        if (ok) { g->trames_ok++; pret = trame(g, us, out); }
        g->n = 0;
        return pret;
    }
    if (g->n == 0) return false;                                   // hors trame
    if (g->n >= sizeof g->buf - 1) { g->n = 0; return false; }     // trop long : jeté
    g->buf[g->n++] = c;
    return false;
}
