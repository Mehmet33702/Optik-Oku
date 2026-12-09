package io.github.mehmet33702.optikoku;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.Toast;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.print.PrintHelper;

import com.getcapacitor.BridgeActivity;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

public class MainActivity extends BridgeActivity {
    private static final int CAMERA_REQ_CODE = 1001;
    private static final int FILE_CHOOSER_REQ_CODE = 1002;
    private static final int STORAGE_REQ_CODE = 1003;
    private static final int MAX_BASE64_LEN = 25 * 1024 * 1024;
    private static final Set<String> ALLOWED_MIMES = new HashSet<>(Arrays.asList(
            "application/pdf",
            "image/png",
            "image/jpeg",
            "text/csv",
            "application/json"
    ));

    private PermissionRequest pendingWebPermission;
    private ValueCallback<Uri[]> filePathCallback;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        WebView webView = getBridge().getWebView();
        WebSettings settings = webView.getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setAllowContentAccess(true);
        settings.setGeolocationEnabled(false);
        settings.setSaveFormData(false);

        webView.addJavascriptInterface(new NativeDownloader(), "AndroidBridge");

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                    filePathCallback = null;
                }
                filePathCallback = callback;

                Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                String[] acceptTypes = (params != null) ? params.getAcceptTypes() : null;
                boolean wantsJson = false;
                if (acceptTypes != null) {
                    for (String t : acceptTypes) {
                        if (t != null && t.toLowerCase(Locale.ROOT).contains("json")) {
                            wantsJson = true;
                            break;
                        }
                    }
                }
                if (wantsJson) {
                    intent.setType("application/json");
                } else {
                    intent.setType("*/*");
                    intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"image/*", "application/pdf"});
                    if (params != null && params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
                        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                    }
                }

                try {
                    startActivityForResult(Intent.createChooser(intent, "Dosya Seçin"), FILE_CHOOSER_REQ_CODE);
                    return true;
                } catch (Exception e) {
                    if (filePathCallback != null) {
                        filePathCallback.onReceiveValue(null);
                        filePathCallback = null;
                    }
                    return false;
                }
            }

            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(() -> {
                    if (request == null) return;
                    String[] resources = request.getResources();
                    if (resources == null || resources.length == 0) {
                        request.deny();
                        return;
                    }
                    boolean wantsVideo = false;
                    for (String res : resources) {
                        if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res)) {
                            wantsVideo = true;
                        } else {
                            request.deny();
                            return;
                        }
                    }
                    if (!wantsVideo) {
                        request.deny();
                        return;
                    }
                    if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.CAMERA)
                            == PackageManager.PERMISSION_GRANTED) {
                        request.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
                    } else {
                        if (pendingWebPermission != null) {
                            pendingWebPermission.deny();
                        }
                        pendingWebPermission = request;
                        ActivityCompat.requestPermissions(
                                MainActivity.this,
                                new String[]{Manifest.permission.CAMERA},
                                CAMERA_REQ_CODE
                        );
                    }
                });
            }
        });
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == FILE_CHOOSER_REQ_CODE) {
            if (filePathCallback != null) {
                Uri[] results = null;
                if (resultCode == Activity.RESULT_OK && data != null) {
                    ClipData clipData = data.getClipData();
                    if (clipData != null && clipData.getItemCount() > 0) {
                        List<Uri> uris = new ArrayList<>();
                        for (int i = 0; i < clipData.getItemCount(); i++) {
                            Uri u = clipData.getItemAt(i).getUri();
                            if (u != null && "content".equalsIgnoreCase(u.getScheme())) {
                                uris.add(u);
                            }
                        }
                        if (!uris.isEmpty()) {
                            results = uris.toArray(new Uri[0]);
                        }
                    } else if (data.getData() != null) {
                        Uri u = data.getData();
                        if ("content".equalsIgnoreCase(u.getScheme())) {
                            results = new Uri[]{u};
                        }
                    }
                }
                filePathCallback.onReceiveValue(results);
                filePathCallback = null;
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == CAMERA_REQ_CODE && pendingWebPermission != null) {
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                pendingWebPermission.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
            } else {
                pendingWebPermission.deny();
            }
            pendingWebPermission = null;
        }
    }

    @Override
    public void onDestroy() {
        if (pendingWebPermission != null) {
            pendingWebPermission.deny();
            pendingWebPermission = null;
        }
        if (filePathCallback != null) {
            filePathCallback.onReceiveValue(null);
            filePathCallback = null;
        }
        super.onDestroy();
    }

    private static String normalizeMime(String rawMime) {
        if (rawMime == null) return "";
        String base = rawMime.toLowerCase(Locale.ROOT).trim();
        int semi = base.indexOf(';');
        if (semi >= 0) {
            base = base.substring(0, semi).trim();
        }
        return base;
    }

    private boolean isTrustedLocalOrigin(WebView webView) {
        if (webView == null) return false;
        final String[] urlHolder = new String[1];
        if (android.os.Looper.myLooper() == android.os.Looper.getMainLooper()) {
            urlHolder[0] = webView.getUrl();
        } else {
            final java.util.concurrent.CountDownLatch latch = new java.util.concurrent.CountDownLatch(1);
            runOnUiThread(() -> {
                try {
                    urlHolder[0] = webView.getUrl();
                } finally {
                    latch.countDown();
                }
            });
            try {
                latch.await(1500, java.util.concurrent.TimeUnit.MILLISECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return false;
            }
        }
        String u = urlHolder[0];
        if (u == null) return false;
        Uri parsed = Uri.parse(u);
        String scheme = parsed.getScheme();
        String host = parsed.getHost();
        return "https".equalsIgnoreCase(scheme)
                && ("localhost".equalsIgnoreCase(host) || "127.0.0.1".equals(host));
    }

    public class NativeDownloader {
        @JavascriptInterface
        public void printImage(String base64Data, String jobName) {
            if (!isTrustedLocalOrigin(getBridge().getWebView())) {
                return;
            }
            try {
                if (base64Data == null || base64Data.isEmpty() || base64Data.length() > MAX_BASE64_LEN) {
                    throw new IllegalArgumentException("Geçersiz yazdırma verisi");
                }
                byte[] bytes = Base64.decode(base64Data, Base64.DEFAULT);
                Bitmap bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
                if (bmp == null) {
                    throw new IllegalArgumentException("Görüntü çözümlenemedi");
                }
                String cleanJob = (jobName != null ? jobName : "Optik-Oku-Form")
                        .replaceAll("[^a-zA-Z0-9._-]", "_");
                if (cleanJob.isEmpty() || cleanJob.length() > 80) {
                    cleanJob = "Optik-Oku-Form";
                }
                final String finalJob = cleanJob;
                runOnUiThread(() -> {
                    PrintHelper printer = new PrintHelper(MainActivity.this);
                    printer.setScaleMode(PrintHelper.SCALE_MODE_FIT);
                    printer.printBitmap(finalJob, bmp, () -> {
                        if (!bmp.isRecycled()) {
                            bmp.recycle();
                        }
                    });
                });
            } catch (Exception e) {
                runOnUiThread(() -> Toast.makeText(
                        MainActivity.this,
                        "Yazdırma başlatılamadı",
                        Toast.LENGTH_LONG
                ).show());
            }
        }

        @JavascriptInterface
        public void saveBase64File(String base64Data, String fileName, String mimeType) {
            if (!isTrustedLocalOrigin(getBridge().getWebView())) {
                return;
            }
            try {
                if (base64Data == null || base64Data.isEmpty() || base64Data.length() > MAX_BASE64_LEN) {
                    throw new IllegalArgumentException("Geçersiz veya çok büyük dosya verisi");
                }
                String safeMime = normalizeMime(mimeType);
                if (!ALLOWED_MIMES.contains(safeMime)) {
                    throw new IllegalArgumentException("İzin verilmeyen dosya türü");
                }
                String cleanName = (fileName != null ? fileName : "dosya")
                        .replaceAll("[^a-zA-Z0-9._-]", "_")
                        .replaceAll("^\\.+", "");
                if (cleanName.isEmpty() || cleanName.length() > 100) {
                    cleanName = "optik-oku-cikti";
                }

                byte[] bytes = Base64.decode(base64Data, Base64.DEFAULT);
                if (bytes.length == 0) {
                    throw new IllegalArgumentException("Boş dosya verisi");
                }
                if ("application/pdf".equals(safeMime)) {
                    if (bytes.length < 5 || bytes[0] != 0x25 || bytes[1] != 0x50 || bytes[2] != 0x44 || bytes[3] != 0x46 || bytes[4] != 0x2D) {
                        throw new IllegalArgumentException("Geçersiz PDF imzası");
                    }
                } else if ("image/png".equals(safeMime)) {
                    if (bytes.length < 8 || (bytes[0] & 0xFF) != 0x89 || bytes[1] != 0x50 || bytes[2] != 0x4E || bytes[3] != 0x47) {
                        throw new IllegalArgumentException("Geçersiz PNG imzası");
                    }
                } else if ("image/jpeg".equals(safeMime)) {
                    if (bytes.length < 3 || (bytes[0] & 0xFF) != 0xFF || (bytes[1] & 0xFF) != 0xD8 || (bytes[2] & 0xFF) != 0xFF) {
                        throw new IllegalArgumentException("Geçersiz JPEG imzası");
                    }
                } else if ("application/json".equals(safeMime)) {
                    if (bytes.length == 0 || bytes.length > 512 * 1024) {
                        throw new IllegalArgumentException("Geçersiz yedek boyutu");
                    }
                    String jsonCheck = new String(bytes, java.nio.charset.StandardCharsets.UTF_8).trim();
                    if (!jsonCheck.startsWith("{") || !jsonCheck.endsWith("}")) {
                        throw new IllegalArgumentException("Geçersiz JSON yedek biçimi");
                    }
                }
                final String finalName = cleanName;

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, finalName);
                    values.put(MediaStore.Downloads.MIME_TYPE, safeMime);
                    values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                    values.put(MediaStore.Downloads.IS_PENDING, 1);

                    Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (uri == null) {
                        throw new IOException("MediaStore kaydı oluşturulamadı");
                    }
                    try (OutputStream out = getContentResolver().openOutputStream(uri)) {
                        if (out == null) throw new IOException("Çıktı akışı açılamadı");
                        out.write(bytes);
                    }
                    ContentValues done = new ContentValues();
                    done.put(MediaStore.Downloads.IS_PENDING, 0);
                    getContentResolver().update(uri, done, null, null);
                } else {
                    if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.WRITE_EXTERNAL_STORAGE)
                            != PackageManager.PERMISSION_GRANTED) {
                        ActivityCompat.requestPermissions(
                                MainActivity.this,
                                new String[]{Manifest.permission.WRITE_EXTERNAL_STORAGE},
                                STORAGE_REQ_CODE
                        );
                        throw new SecurityException("Depolama izni gerekli");
                    }
                    File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                    if (!dir.exists() && !dir.mkdirs()) {
                        throw new IOException("İndirilenler klasörü oluşturulamadı");
                    }
                    File file = new File(dir, finalName);
                    if (!file.getCanonicalPath().startsWith(dir.getCanonicalPath() + File.separator)) {
                        throw new SecurityException("Geçersiz dosya yolu");
                    }
                    try (FileOutputStream fos = new FileOutputStream(file)) {
                        fos.write(bytes);
                    }
                }
                runOnUiThread(() -> Toast.makeText(
                        MainActivity.this,
                        "İndirilenler klasörüne kaydedildi: " + finalName,
                        Toast.LENGTH_LONG
                ).show());
            } catch (Exception e) {
                runOnUiThread(() -> Toast.makeText(
                        MainActivity.this,
                        "Dosya kaydedilemedi",
                        Toast.LENGTH_LONG
                ).show());
            }
        }
    }
}
