# Écoute CAN

Programme pour la carte Waveshare ESP32-S3-RS485-CAN(-U). Il écoute un bus CAN sans jamais rien y envoyer,
cherche le débit tout seul, lit un GPS (NMEA) et sort une ligne par trame et par position sur l'USB.
La page `www/ecoute.html` l'installe et enregistre les captures. Le format des lignes est décrit en tête de `main/main.c`.

Compiler (ESP-IDF 5.4.2), puis refaire le fichier unique installé par la page :

    idf.py build
    cd build
    esptool.py --chip esp32s3 merge_bin -o ../../../www/firmware/ecoute-can.bin --flash_mode dio --flash_size 16MB --flash_freq 80m 0x0 bootloader/bootloader.bin 0x8000 partition_table/partition-table.bin 0x10000 ecoute_can.bin

Essais sans carte :

- lecture GPS et recherche du débit, sur PC : commande en tête de `tests/test_hote.c` ;
- programme complet dans l'émulateur QEMU, bus simulé : `idf.py -B bq -D SDKCONFIG=bq/sdkconfig -D ESSAI_QEMU=1 -D "SDKCONFIG_DEFAULTS=sdkconfig.defaults;tests/sdkconfig.qemu" build`.
  Cette version ne doit jamais aller sur une vraie carte.
