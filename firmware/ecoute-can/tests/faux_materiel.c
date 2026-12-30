// Essai dans l'émulateur QEMU seulement (idf.py -D ESSAI_QEMU=1) : remplace le bus CAN et l'USB, que
// QEMU ne connaît pas sur l'ESP32-S3. Bus simulé à 250 kbit/s, 200 trames/s. Le reste est le vrai programme.
#include <stdlib.h>
#include <string.h>
#include "driver/twai.h"
#include "esp_rom_uart.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

static bool bon;
static uint32_t n, err;

esp_err_t __wrap_twai_driver_install(const twai_general_config_t *g, const twai_timing_config_t *t, const twai_filter_config_t *f) {
    if (g->mode != TWAI_MODE_LISTEN_ONLY || g->tx_io == 15) abort();
    bon = t->quanta_resolution_hz == 5000000;
    err = 0;
    return ESP_OK;
}
esp_err_t __wrap_twai_start(void) { return ESP_OK; }
esp_err_t __wrap_twai_stop(void) { return ESP_OK; }
esp_err_t __wrap_twai_driver_uninstall(void) { return ESP_OK; }
esp_err_t __wrap_twai_receive(twai_message_t *m, TickType_t d) {
    vTaskDelay(5);
    // de 12 à 20 s : bus illisible, pour essayer la perte de débit
    int64_t s = esp_timer_get_time() / 1000000;
    if (!bon || (s >= 12 && s < 20)) { err += 2; return ESP_ERR_TIMEOUT; }
    memset(m, 0, sizeof *m);
    n++;
    if (n % 4 == 0) { m->extd = 1; m->identifier = 0x18FF0A03; m->data_length_code = 8; memcpy(m->data, "\xE0\x04\x01\x50\x12\x34\x56\x78", 8); }
    else if (n % 101 == 0) { m->identifier = 0x701; m->rtr = 1; m->data_length_code = 1; }
    else { m->identifier = 0x181 + n % 3; m->data_length_code = 4; memcpy(m->data, &n, 4); }
    return ESP_OK;
}
esp_err_t __wrap_twai_get_status_info(twai_status_info_t *s) { memset(s, 0, sizeof *s); s->bus_error_count = err; return ESP_OK; }

esp_err_t __wrap_usb_serial_jtag_driver_install(void *c) { return ESP_OK; }
bool __wrap_usb_serial_jtag_is_connected(void) { return true; }
int __wrap_usb_serial_jtag_write_bytes(const void *s, size_t t, TickType_t d) {
    static portMUX_TYPE v = portMUX_INITIALIZER_UNLOCKED;
    portENTER_CRITICAL(&v);
    for (size_t i = 0; i < t; i++) esp_rom_output_tx_one_char(((const char *)s)[i]);
    portEXIT_CRITICAL(&v);
    return t;
}
