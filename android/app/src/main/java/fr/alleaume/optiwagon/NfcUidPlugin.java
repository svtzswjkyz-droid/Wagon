package fr.alleaume.optiwagon;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.nfc.NfcAdapter;
import android.nfc.Tag;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Lecture de l'identifiant (UID) des badges NFC des plots.
 * Renvoie l'UID dans le même format que le Web NFC de Chrome : octets en hexa séparés par « : »,
 * dans l'ordre donné par Android (ex. 5A:61:46:14:53:01:04:E0 pour un badge ISO 15693).
 */
@CapacitorPlugin(name = "NfcUid")
public class NfcUidPlugin extends Plugin {

    private boolean actif = false;

    @PluginMethod
    public void etat(PluginCall call) {
        NfcAdapter a = NfcAdapter.getDefaultAdapter(getContext());
        JSObject r = new JSObject();
        r.put("present", a != null);
        r.put("allume", a != null && a.isEnabled());
        r.put("actif", actif);
        call.resolve(r);
    }

    /**
     * Ouvre une adresse. Avec chrome:true, uniquement dans Chrome (Edge est souvent bloqué sur les
     * téléphones pros) : si Chrome n'est pas installé, rien ne s'ouvre et la réponse dit chrome:false.
     */
    @PluginMethod
    public void ouvrirNavigateur(PluginCall call) {
        String url = call.getString("url");
        if (url == null) { call.reject("adresse manquante"); return; }
        boolean viaChrome = Boolean.TRUE.equals(call.getBoolean("chrome", true));
        Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        if (viaChrome) i.setPackage("com.android.chrome");
        JSObject r = new JSObject();
        try {
            getContext().startActivity(i);
            r.put("ouvert", true);
            r.put("chrome", viaChrome);
        } catch (Exception e) {
            r.put("ouvert", false);
            r.put("chrome", false);
        }
        call.resolve(r);
    }

    @PluginMethod
    public void demarrer(PluginCall call) {
        NfcAdapter a = NfcAdapter.getDefaultAdapter(getContext());
        if (a == null) { call.reject("Ce téléphone n'a pas de lecteur NFC."); return; }
        if (!a.isEnabled()) { call.reject("Le NFC est coupé : active-le dans les réglages du téléphone."); return; }
        actif = true;
        activer();
        call.resolve();
    }

    @PluginMethod
    public void arreter(PluginCall call) {
        actif = false;
        desactiver();
        call.resolve();
    }

    private void activer() {
        Activity act = getActivity();
        NfcAdapter a = NfcAdapter.getDefaultAdapter(getContext());
        if (act == null || a == null) return;
        int flags = NfcAdapter.FLAG_READER_NFC_A | NfcAdapter.FLAG_READER_NFC_B | NfcAdapter.FLAG_READER_NFC_F
            | NfcAdapter.FLAG_READER_NFC_V | NfcAdapter.FLAG_READER_SKIP_NDEF_CHECK | NfcAdapter.FLAG_READER_NO_PLATFORM_SOUNDS;
        act.runOnUiThread(() -> a.enableReaderMode(act, this::lu, flags, null));
    }

    private void desactiver() {
        Activity act = getActivity();
        NfcAdapter a = NfcAdapter.getDefaultAdapter(getContext());
        if (act == null || a == null) return;
        act.runOnUiThread(() -> a.disableReaderMode(act));
    }

    private void lu(Tag tag) {
        byte[] id = tag.getId();
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < id.length; i++) {
            if (i > 0) sb.append(':');
            sb.append(String.format("%02X", id[i] & 0xFF));
        }
        JSObject r = new JSObject();
        r.put("serialNumber", sb.toString());
        notifyListeners("badge", r);
    }

    // le mode lecteur s'arrête quand l'appli passe en arrière-plan : on le relance au retour
    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        if (actif) activer();
    }

    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        if (actif) desactiver();
    }
}
