// Écoute CAN pour carte Waveshare ESP32-S3-RS485-CAN(-U).
//
// ÉCOUTE SEULE. Trois protections, indépendantes :
//  1. contrôleur TWAI en mode TWAI_MODE_LISTEN_ONLY : ni trame, ni acquittement ;
//  2. correction Espressif CONFIG_TWAI_ERRATA_FIX_LISTEN_ONLY_DOM (sinon la puce envoie des
//     bits dominants quand elle voit une erreur) : vérifiée à la compilation ci-dessous ;
//  3. la sortie du contrôleur n'est pas reliée à la puce CAN de la carte : GPIO15 est tenue à
//     l'état haut (= bus au repos), et la sortie TWAI part sur GPIO47, qui n'est reliée à rien.
//
// Sortie sur l'USB, une ligne par événement, temps en microsecondes depuis le démarrage :
//  INFO,us,ecoute-can,version
//  ETAT,us,demarrage | ETAT,us,trouve,débit | ETAT,us,perdu,débit
//  CAN,us,S|E,ID hexa,D|R,longueur,données hexa          (S = ID 11 bits, E = ID 29 bits)
//  GPS,us,0|1,lat,lon,date,utc,fix,satellites,hdop,km/h,cap   (champ vide = inconnu)
//  STAT,us,débit,cale|recherche,trames,erreurs,perdues,trames NMEA

#include <inttypes.h>
#include <stdarg.h>
#include <stdio.h>
#include <string.h>
#include "sdkconfig.h"
#include "driver/gpio.h"
#include "driver/twai.h"
#include "driver/uart.h"
#include "driver/usb_serial_jtag.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/task.h"
#include "debit.h"
#include "nmea.h"

#ifndef CONFIG_TWAI_ERRATA_FIX_LISTEN_ONLY_DOM
#error "Correction écoute seule absente : ne pas compiler sans elle."
#endif

#define VERSION "1.0"

// Brochage : schéma Waveshare ESP32-S3-RS485-CAN
#define PUCE_CAN_TXD GPIO_NUM_15     // vers l'émetteur CAN : tenue à l'état haut, jamais pilotée
#define PUCE_CAN_RXD GPIO_NUM_16
#define BROCHE_VIDE  GPIO_NUM_47     // reliée à rien sur la carte
#define GPS_RX_20    GPIO_NUM_44     // connecteur 2x10 au pas de 2 mm, broche 7 (RXD)
#define GPS_RX_SH    GPIO_NUM_2      // petit connecteur SH1.0 à 4 points, broche 2 (IO2)

typedef struct { int64_t us; twai_message_t m; } trame_t;

static QueueHandle_t file;
static volatile uint32_t nb_trames, nb_erreurs, nb_perdues, debit_actuel, nb_nmea[2];
static volatile bool cale;

static void ligne(const char *format, ...) {
    char t[160];
    va_list a;
    va_start(a, format);
    int n = vsnprintf(t, sizeof t, format, a);
    va_end(a);
    if (n >= (int)sizeof t) n = sizeof t - 1;
    // Tout ou rien : une ligne n'est jamais coupée
    if (usb_serial_jtag_write_bytes(t, n, pdMS_TO_TICKS(50)) != n && usb_serial_jtag_is_connected())
        __atomic_fetch_add(&nb_perdues, 1, __ATOMIC_RELAXED);
}

// ---------- CAN ----------
typedef struct { uint32_t kbit; twai_timing_config_t t; } debit_t;
static const debit_t DEBITS[] = {
    { 500, TWAI_TIMING_CONFIG_500KBITS() }, { 250, TWAI_TIMING_CONFIG_250KBITS() },
    { 125, TWAI_TIMING_CONFIG_125KBITS() }, { 1000, TWAI_TIMING_CONFIG_1MBITS() },
    { 800, TWAI_TIMING_CONFIG_800KBITS() }, { 100, TWAI_TIMING_CONFIG_100KBITS() },
    { 50, TWAI_TIMING_CONFIG_50KBITS() },   { 20, TWAI_TIMING_CONFIG_20KBITS() },
};

// Écoute à un débit. Revient quand il faut en essayer un autre.
static void ecouter(const debit_t *d) {
    twai_general_config_t g = TWAI_GENERAL_CONFIG_DEFAULT(BROCHE_VIDE, PUCE_CAN_RXD, TWAI_MODE_LISTEN_ONLY);
    g.tx_queue_len = 0;
    g.rx_queue_len = 256;
    g.alerts_enabled = TWAI_ALERT_NONE;
    twai_filter_config_t f = TWAI_FILTER_CONFIG_ACCEPT_ALL();
    ESP_ERROR_CHECK(twai_driver_install(&g, &d->t, &f));
    ESP_ERROR_CHECK(twai_start());
    debit_actuel = d->kbit;
    cale = false;

    uint32_t base_err = nb_erreurs, base_perdues = 0, trames = 0;
    uint32_t err_fenetre = 0, trames_fenetre = 0;
    int64_t t0 = esp_timer_get_time(), fenetre = t0;
    for (;;) {
        trame_t x;
        bool recue = twai_receive(&x.m, pdMS_TO_TICKS(20)) == ESP_OK;
        x.us = esp_timer_get_time();
        if (recue) {
            trames++;
            nb_trames++;
            if (xQueueSend(file, &x, 0) != pdTRUE) __atomic_fetch_add(&nb_perdues, 1, __ATOMIC_RELAXED);
        }
        twai_status_info_t s;
        twai_get_status_info(&s);
        nb_erreurs = base_err + s.bus_error_count;
        uint32_t perdues = s.rx_missed_count + s.rx_overrun_count;
        if (perdues != base_perdues) {
            __atomic_fetch_add(&nb_perdues, perdues - base_perdues, __ATOMIC_RELAXED);
            base_perdues = perdues;
        }
        if (!cale) {
            debit_avis_t a = debit_avis(trames, s.bus_error_count, (x.us - t0) / 1000);
            if (a == DEBIT_SUIVANT) break;
            if (a == DEBIT_BON) {
                cale = true;
                fenetre = x.us; err_fenetre = s.bus_error_count; trames_fenetre = trames;
                ligne("ETAT,%" PRId64 ",trouve,%" PRIu32 "\n", x.us, d->kbit);
            }
        } else if (x.us - fenetre >= 3000000) {
            // Débit perdu : que des erreurs pendant 3 s. Un bus silencieux (wagon coupé) ne change rien.
            if (trames == trames_fenetre && s.bus_error_count - err_fenetre >= 50) {
                ligne("ETAT,%" PRId64 ",perdu,%" PRIu32 "\n", x.us, d->kbit);
                break;
            }
            fenetre = x.us; err_fenetre = s.bus_error_count; trames_fenetre = trames;
        }
    }
    cale = false;
    twai_stop();
    twai_driver_uninstall();
}

static void tache_can(void *p) {
    for (int i = 0;; i = (i + 1) % (sizeof DEBITS / sizeof *DEBITS)) ecouter(&DEBITS[i]);
}

static void tache_sortie(void *p) {
    trame_t x;
    for (;;) {
        xQueueReceive(file, &x, portMAX_DELAY);
        char h[17] = "";
        int n = x.m.data_length_code > 8 ? 8 : x.m.data_length_code;
        if (!x.m.rtr) for (int i = 0; i < n; i++) sprintf(h + 2 * i, "%02X", x.m.data[i]);
        ligne(x.m.extd ? "CAN,%" PRId64 ",E,%08" PRIX32 ",%c,%d,%s\n" : "CAN,%" PRId64 ",S,%03" PRIX32 ",%c,%d,%s\n",
              x.us, x.m.identifier, x.m.rtr ? 'R' : 'D', n, h);
    }
}

// ---------- GPS ----------
static void nombre(char *t, size_t n, const char *format, double v, bool connu) {
    if (connu) snprintf(t, n, format, v); else t[0] = 0;
}

static void sortir_position(const position_t *p) {
    char la[16], lo[16], q[8], s[8], h[12], k[12], c[12];
    nombre(la, sizeof la, "%.7f", p->lat, p->valide);
    nombre(lo, sizeof lo, "%.7f", p->lon, p->valide);
    nombre(q, sizeof q, "%.0f", p->qualite, p->qualite >= 0);
    nombre(s, sizeof s, "%.0f", p->satellites, p->satellites >= 0);
    nombre(h, sizeof h, "%.2f", p->hdop, p->hdop >= 0);
    nombre(k, sizeof k, "%.2f", p->kmh, p->kmh >= 0);
    nombre(c, sizeof c, "%.1f", p->cap, p->cap >= 0);
    ligne("GPS,%" PRId64 ",%d,%s,%s,%s,%s,%s,%s,%s,%s,%s\n",
          p->us, p->valide, la, lo, p->date, p->utc, q, s, h, k, c);
}

typedef struct { int n; uart_port_t uart; gpio_num_t rx; } prise_gps_t;
static const prise_gps_t PRISES[2] = { { 0, UART_NUM_1, GPS_RX_20 }, { 1, UART_NUM_2, GPS_RX_SH } };

// Rien n'est envoyé au GPS. 38400 bauds d'origine selon EBYTE ; sinon on essaie les autres.
static void tache_gps(void *arg) {
    const prise_gps_t *u = arg;
    static const int BAUDS[] = { 38400, 9600, 115200 };
    static nmea_t etats[2];
    nmea_t *g = &etats[u->n];
    uart_config_t c = { .baud_rate = BAUDS[0], .data_bits = UART_DATA_8_BITS, .parity = UART_PARITY_DISABLE,
                        .stop_bits = UART_STOP_BITS_1, .flow_ctrl = UART_HW_FLOWCTRL_DISABLE, .source_clk = UART_SCLK_DEFAULT };
    ESP_ERROR_CHECK(uart_driver_install(u->uart, 2048, 0, 0, NULL, 0));
    ESP_ERROR_CHECK(uart_param_config(u->uart, &c));
    ESP_ERROR_CHECK(uart_set_pin(u->uart, UART_PIN_NO_CHANGE, u->rx, UART_PIN_NO_CHANGE, UART_PIN_NO_CHANGE));
    gpio_pullup_en(u->rx);
    int i = 0;
    int64_t bon = esp_timer_get_time();
    for (;;) {
        uint8_t b[128];
        int n = uart_read_bytes(u->uart, b, sizeof b, pdMS_TO_TICKS(20));
        int64_t us = esp_timer_get_time();
        uint32_t avant = g->trames_ok;
        for (int k = 0; k < n; k++) {
            position_t p;
            if (nmea_octet(g, b[k], us, &p)) sortir_position(&p);
        }
        nb_nmea[u->n] = g->trames_ok;
        if (g->trames_ok != avant) bon = us;
        else if (us - bon > 5000000) {
            i = (i + 1) % 3;
            uart_set_baudrate(u->uart, BAUDS[i]);
            uart_flush_input(u->uart);
            bon = us;
        }
    }
}

void app_main(void) {
    // En premier : bus au repos, avant toute autre chose
    gpio_set_level(PUCE_CAN_TXD, 1);
    gpio_config_t tx = { .pin_bit_mask = 1ULL << PUCE_CAN_TXD, .mode = GPIO_MODE_OUTPUT, .pull_up_en = GPIO_PULLUP_ENABLE };
    gpio_config(&tx);
    gpio_set_level(PUCE_CAN_TXD, 1);

    usb_serial_jtag_driver_config_t usb = { .tx_buffer_size = 32768, .rx_buffer_size = 256 };
    ESP_ERROR_CHECK(usb_serial_jtag_driver_install(&usb));
    ligne("\nETAT,%" PRId64 ",demarrage\n", esp_timer_get_time());

    file = xQueueCreate(2000, sizeof(trame_t));
    configASSERT(file);
    xTaskCreatePinnedToCore(tache_can, "can", 4096, NULL, 20, NULL, 1);
    xTaskCreatePinnedToCore(tache_sortie, "sortie", 4096, NULL, 10, NULL, 0);
    for (int i = 0; i < 2; i++) xTaskCreatePinnedToCore(tache_gps, "gps", 4096, (void *)&PRISES[i], 8, NULL, 0);

    for (;;) {
        int64_t us = esp_timer_get_time();
        ligne("INFO,%" PRId64 ",ecoute-can,%s\n", us, VERSION);
        ligne("STAT,%" PRId64 ",%" PRIu32 ",%s,%" PRIu32 ",%" PRIu32 ",%" PRIu32 ",%" PRIu32 "\n", us, debit_actuel,
              cale ? "cale" : "recherche", nb_trames, nb_erreurs, nb_perdues, nb_nmea[0] + nb_nmea[1]);
        vTaskDelay(pdMS_TO_TICKS(1000));
    }
}
