package dev.zian.ideas;

import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import java.io.*;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

final class Nutstore {
    private static final int LIMIT = 32 * 1024 * 1024;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final WebView view;
    private volatile String result;
    private volatile boolean closed;

    Nutstore(WebView view) { this.view = view; }

    void close() {
        closed = true;
        worker.shutdownNow();
    }

    @JavascriptInterface public String take() {
        String value = result;
        result = null;
        return value;
    }

    @JavascriptInterface public void request(String account, String password, String side, String upload) {
        if (closed) return;
        worker.execute(() -> {
            String error = "";
            try {
                result = transfer(account, password, side, upload);
            } catch (Exception ex) {
                error = ex.getMessage() == null ? "网络连接失败" : ex.getMessage();
            }
            String callback = "window.finishDav(" + JSONObject.quote(error) + ")";
            view.post(() -> { if (!closed) view.evaluateJavascript(callback, null); });
        });
    }

    private String transfer(String account, String password, String side, String upload) throws IOException {
        if (!side.equals("phone") && !side.equals("desktop")) throw new IOException("同步对象无效");
        if (!upload.isEmpty() && !side.equals("phone")) throw new IOException("手机仅可上传笔记修改");
        URL url = new URL("https://dav.jianguoyun.com/dav/ZIAN-Ideas/" + side + "-v1.json");
        HttpsURLConnection connection = (HttpsURLConnection) url.openConnection();
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(15000);
            connection.setReadTimeout(60000);
            connection.setUseCaches(false);
            byte[] credentials = (account + ":" + password).getBytes(StandardCharsets.UTF_8);
            connection.setRequestProperty("Authorization", "Basic " + Base64.encodeToString(credentials, Base64.NO_WRAP));
            if (!upload.isEmpty()) {
                byte[] bytes = upload.getBytes(StandardCharsets.UTF_8);
                if (bytes.length > LIMIT) throw new IOException("待同步内容超过 32 MiB");
                connection.setRequestMethod("PUT");
                connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                connection.setDoOutput(true);
                connection.setFixedLengthStreamingMode(bytes.length);
                try (OutputStream out = connection.getOutputStream()) { out.write(bytes); }
            }
            int status = connection.getResponseCode();
            if (status == 404 && upload.isEmpty()) return "null";
            if (status < 200 || status >= 300) throw new IOException("坚果云 HTTP " + status + "，请检查账号、应用密码和配额。");
            if (!upload.isEmpty()) return "true";
            try (InputStream input = connection.getInputStream()) {
                ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                byte[] buffer = new byte[16384];
                int count;
                while ((count = input.read(buffer)) != -1) {
                    if (bytes.size() + count > LIMIT) throw new IOException("同步文件超过 32 MiB");
                    bytes.write(buffer, 0, count);
                }
                return bytes.toString("UTF-8");
            }
        } finally {
            connection.disconnect();
        }
    }
}
