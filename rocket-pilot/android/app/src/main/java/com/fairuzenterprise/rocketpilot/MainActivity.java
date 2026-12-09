// Rocket Pilot · © 2026 Fairuz Enterprise
// Pembungkus WebView yang sama dengan APK Fairuz Enterprise lainnya:
// layar penuh, game dari assets/index.html, tombol Kembali = Escape (menu jeda),
// dua kali Kembali dalam 2 detik = keluar, suara dijeda saat aplikasi ditinggalkan.
// Multiplayer: FEAndroid.lanHost/lanRooms menjalankan LanServer, jadi mabar cukup pakai HP.
package com.fairuzenterprise.rocketpilot;

import android.app.Activity;
import android.content.ContentValues;
import android.content.Intent;
import android.net.wifi.WifiManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;

public class MainActivity extends Activity {

    // Disuntikkan setelah halaman dimuat: mencatat AudioContext supaya bisa dijeda,
    // dan mengubah link download (a[download]) menjadi simpan file lewat FEAndroid.save.
    private static final String HOOK = "(function(){if(window.__fe)return;window.__fe=1;var L=[];var A=window.AudioContext||window.webkitAudioContext;if(A){var P=function(o){var c=o?new A(o):new A();L.push(c);return c};P.prototype=A.prototype;window.AudioContext=P;window.webkitAudioContext=P;}window.__fePause=function(p){L.forEach(function(c){try{p?c.suspend():c.resume()}catch(e){}});document.querySelectorAll('audio,video').forEach(function(a){try{if(p){a.__w=!a.paused;a.pause()}else if(a.__w){a.play()}}catch(e){}})};function save(h,n){fetch(h).then(function(r){return r.blob()}).then(function(b){var f=new FileReader();f.onload=function(){FEAndroid.save(n||'file',String(f.result).split(',')[1],b.type||'application/octet-stream')};f.readAsDataURL(b)}).catch(function(e){FEAndroid.toast('Gagal menyimpan file')})}var oc=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){if(this.hasAttribute('download')&&this.href){save(this.href,this.getAttribute('download'));return}return oc.apply(this,arguments)};document.addEventListener('click',function(e){var a=e.target&&e.target.closest&&e.target.closest('a[download]');if(a&&a.href){e.preventDefault();save(a.href,a.getAttribute('download'))}},true);})()";

    private static final String BACK_KEY = "try{['keydown','keyup'].forEach(function(t){document.dispatchEvent(new KeyboardEvent(t,{key:'Escape',code:'Escape',keyCode:27,which:27,bubbles:true}));window.dispatchEvent(new KeyboardEvent(t,{key:'Escape',code:'Escape',keyCode:27,which:27,bubbles:true}))})}catch(e){}";

    private WebView web;
    private long lastBack = 0;
    private LanServer lan;
    private WifiManager.MulticastLock multicast;
    private byte[] pageCache;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(lp);
        }

        web = new WebView(this);
        web.setBackgroundColor(0xFF000000);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(true);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setTextZoom(100);

        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                view.evaluateJavascript(HOOK, null);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String scheme = uri.getScheme();
                if ("http".equals(scheme) || "https".equals(scheme) || "mailto".equals(scheme) || "tel".equals(scheme)) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, uri));
                    } catch (Exception e) {
                        // tidak ada aplikasi yang bisa membuka link ini
                    }
                    return true;
                }
                return false;
            }
        });
        lan = new LanServer(new LanServer.Page() {
            @Override
            public byte[] html() {
                return gamePage();
            }
        });
        web.addJavascriptInterface(new Bridge(), "FEAndroid");
        setContentView(web);
        hideBars();
        web.loadUrl("file:///android_asset/index.html");
    }

    @SuppressWarnings("deprecation")
    private void hideBars() {
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
    }

    private void toastUi(final String m) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                Toast.makeText(MainActivity.this, m, Toast.LENGTH_LONG).show();
            }
        });
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        long now = System.currentTimeMillis();
        if (now - lastBack < 2000) {
            finish();
            return;
        }
        lastBack = now;
        web.evaluateJavascript(BACK_KEY, null);
        Toast.makeText(this, "Tekan Kembali sekali lagi untuk keluar", Toast.LENGTH_SHORT).show();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideBars();
    }

    @Override
    protected void onPause() {
        if (web != null) {
            web.evaluateJavascript("window.__fePause&&window.__fePause(true)", null);
            web.onPause();
            web.pauseTimers();
        }
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) {
            web.onResume();
            web.resumeTimers();
            web.evaluateJavascript("window.__fePause&&window.__fePause(false)", null);
        }
        hideBars();
    }

    /** index.html dari assets, juga disajikan ke teman yang membuka alamat host di Chrome. */
    private synchronized byte[] gamePage() {
        if (pageCache == null) {
            try {
                InputStream in = getAssets().open("index.html");
                ByteArrayOutputStream b = new ByteArrayOutputStream();
                byte[] buf = new byte[65536];
                int n;
                while ((n = in.read(buf)) > 0) b.write(buf, 0, n);
                in.close();
                pageCache = b.toByteArray();
            } catch (Exception e) {
                pageCache = "Rocket Pilot".getBytes();
            }
        }
        return pageCache;
    }

    /** Beberapa HP membuang paket broadcast Wi-Fi kalau tidak ada multicast lock. */
    private void holdMulticast() {
        try {
            if (multicast == null) {
                WifiManager wm = (WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE);
                if (wm == null) return;
                multicast = wm.createMulticastLock("rocket-pilot");
                multicast.setReferenceCounted(false);
            }
            if (!multicast.isHeld()) multicast.acquire();
        } catch (Exception e) {
            // izin atau Wi-Fi tidak tersedia: tetap bisa gabung lewat alamat
        }
    }

    private String lanStatusJson() {
        try {
            JSONObject o = new JSONObject();
            o.put("ok", true);
            o.put("serving", lan.serving());
            o.put("port", lan.port());
            o.put("ips", new JSONArray(LanServer.lanIPs()));
            return o.toString();
        } catch (Exception e) {
            return "{\"ok\":false}";
        }
    }

    @Override
    protected void onDestroy() {
        if (lan != null) lan.shutdown();
        if (multicast != null && multicast.isHeld()) multicast.release();
        if (web != null) {
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    /** Dipanggil dari JavaScript sebagai FEAndroid.save(...) dan FEAndroid.toast(...). */
    public class Bridge {
        @JavascriptInterface
        public void save(String name, String base64, String mime) {
            try {
                byte[] data = Base64.decode(base64, Base64.DEFAULT);
                String where;
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues v = new ContentValues();
                    v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                    v.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                    v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                    Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                    OutputStream out = getContentResolver().openOutputStream(uri);
                    out.write(data);
                    out.close();
                    where = "Download/" + name;
                } else {
                    File f = new File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), name);
                    FileOutputStream out = new FileOutputStream(f);
                    out.write(data);
                    out.close();
                    where = f.getAbsolutePath();
                }
                toastUi("Tersimpan: " + where);
            } catch (Exception e) {
                toastUi("Gagal menyimpan: " + e.getMessage());
            }
        }

        @JavascriptInterface
        public void toast(String m) {
            toastUi(m);
        }

        /** HP ini jadi server multiplayer (Create Room). */
        @JavascriptInterface
        public String lanHost() {
            holdMulticast();
            try {
                lan.startServer(8080);
            } catch (Exception e) {
                try {
                    lan.startServer(0);
                } catch (Exception e2) {
                    return "{\"ok\":false,\"error\":" + JSONObject.quote(String.valueOf(e2.getMessage())) + "}";
                }
            }
            return lanStatusJson();
        }

        @JavascriptInterface
        public String lanStatus() {
            return lanStatusJson();
        }

        @JavascriptInterface
        public void lanStop() {
            lan.stopServer();
        }

        /** Room di Wi-Fi/hotspot yang sama (dari HP lain dan server komputer). */
        @JavascriptInterface
        public String lanRooms() {
            holdMulticast();
            lan.startDiscovery();
            return lan.roomsJson();
        }
    }
}
