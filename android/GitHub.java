package dev.zian.ideas;

import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import java.io.*;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.*;
import javax.net.ssl.HttpsURLConnection;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import java.security.KeyStore;
import org.json.JSONObject;

final class GitHub {
    private static final String ROOT = "https://api.github.com/repos/K-An23/ZIAN-Ideas-Sync";
    private static final int LIMIT = 20 * 1024 * 1024;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final WebView view;
    private final Context context;
    private volatile String result;
    private volatile boolean closed;
    GitHub(WebView view, Context context) { this.view = view; this.context = context.getApplicationContext(); }
    void close() { closed = true; worker.shutdownNow(); }
    @JavascriptInterface public String take() { String text = result; result = null; return text; }
    @JavascriptInterface public boolean hasToken() { return context.getSharedPreferences("github-sync", 0).contains("token"); }
    @JavascriptInterface public void forgetToken() { context.getSharedPreferences("github-sync", 0).edit().remove("token").remove("iv").apply(); }
    private SecretKey secret() throws Exception {
        KeyStore keys = KeyStore.getInstance("AndroidKeyStore"); keys.load(null);
        if (!keys.containsAlias("zian-github-sync")) {
            KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            generator.init(new KeyGenParameterSpec.Builder("zian-github-sync", KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
            generator.generateKey();
        }
        return (SecretKey) keys.getKey("zian-github-sync", null);
    }
    @JavascriptInterface public boolean saveToken(String token) {
        if (token == null || token.trim().isEmpty()) return false;
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding"); cipher.init(Cipher.ENCRYPT_MODE, secret());
            String value = Base64.encodeToString(cipher.doFinal(token.trim().getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP);
            String iv = Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP);
            return context.getSharedPreferences("github-sync", 0).edit().putString("token", value).putString("iv", iv).commit();
        } catch (Exception e) { return false; }
    }
    private String savedToken() throws Exception {
        android.content.SharedPreferences p = context.getSharedPreferences("github-sync", 0);
        if (!p.contains("token")) return "";
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, secret(), new GCMParameterSpec(128, Base64.decode(p.getString("iv", ""), Base64.NO_WRAP)));
        return new String(cipher.doFinal(Base64.decode(p.getString("token", ""), Base64.NO_WRAP)), StandardCharsets.UTF_8);
    }
    @JavascriptInterface public void request(String token, String side, String upload) {
        if (closed) return;
        worker.execute(() -> {
            String error = "";
            try { result = transfer(token, side, upload); }
            catch (Exception e) { error = e.getMessage() == null ? "GitHub 网络连接失败" : e.getMessage(); }
            String callback = "window.finishGithub(" + JSONObject.quote(error) + ")";
            view.post(() -> { if (!closed) view.evaluateJavascript(callback, null); });
        });
    }
    private JSONObject api(String path, String token, JSONObject body, boolean missing) throws Exception {
        HttpsURLConnection c = (HttpsURLConnection) new URL(ROOT + path).openConnection();
        try {
            c.setInstanceFollowRedirects(false); c.setConnectTimeout(20000); c.setReadTimeout(90000);
            c.setRequestProperty("Authorization", "Bearer " + token);
            c.setRequestProperty("Accept", "application/vnd.github+json");
            c.setRequestProperty("X-GitHub-Api-Version", "2022-11-28");
            c.setRequestProperty("User-Agent", "ZIAN-Ideas-Android");
            if (body != null) {
                byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
                c.setRequestMethod("PUT"); c.setDoOutput(true); c.setRequestProperty("Content-Type", "application/json");
                c.setFixedLengthStreamingMode(bytes.length);
                try (OutputStream out = c.getOutputStream()) { out.write(bytes); }
            }
            int status = c.getResponseCode();
            if (missing && status == 404) return null;
            if (status < 200 || status >= 300) throw new IOException("GitHub HTTP " + status + "，请检查令牌权限或稍后重试");
            try (InputStream in = c.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                byte[] buffer = new byte[16384]; int count;
                while ((count = in.read(buffer)) != -1) {
                    if (out.size() + count > 32 * 1024 * 1024) throw new IOException("GitHub 响应过大");
                    out.write(buffer, 0, count);
                }
                return new JSONObject(out.toString("UTF-8"));
            }
        } finally { c.disconnect(); }
    }
    private String transfer(String token, String side, String upload) throws Exception {
        if (token == null || token.trim().isEmpty()) {
            try { token = savedToken(); } catch (Exception e) { throw new IOException("保存的 GitHub 令牌不可读取，请重新输入"); }
        }
        if (token == null || token.trim().isEmpty() || token.contains("\r") || token.contains("\n")) throw new IOException("请输入 GitHub 令牌");
        if (!side.equals("phone") && !side.equals("desktop")) throw new IOException("同步文件无效");
        if (!upload.isEmpty() && !side.equals("phone")) throw new IOException("手机只能写入手机同步文件");
        JSONObject repository = api("", token, null, false);
        if (!repository.optBoolean("private", false)) throw new IOException("同步仓库不是私有仓库，已停止");
        String path = "/contents/" + side + "-v1.json";
        JSONObject entry = api(path, token, null, true);
        if (!upload.isEmpty()) {
            byte[] bytes = upload.getBytes(StandardCharsets.UTF_8);
            if (bytes.length > LIMIT) throw new IOException("同步文件超过 20 MiB");
            JSONObject body = new JSONObject().put("message", "sync: update " + side)
                .put("content", Base64.encodeToString(bytes, Base64.NO_WRAP));
            if (entry != null) body.put("sha", entry.getString("sha"));
            api(path, token, body, false);
            return "true";
        }
        if (entry == null) return "null";
        int size = entry.getInt("size");
        String sha = entry.getString("sha");
        if (!entry.optString("type").equals("file") || size < 0 || size > LIMIT || !sha.matches("[0-9a-f]{40}")) throw new IOException("GitHub 同步文件无效");
        JSONObject blob = api("/git/blobs/" + sha, token, null, false);
        if (!blob.optString("encoding").equals("base64")) throw new IOException("GitHub 文件编码无效");
        byte[] bytes = Base64.decode(blob.getString("content"), Base64.DEFAULT);
        if (bytes.length != size || bytes.length > LIMIT) throw new IOException("GitHub 文件长度无效");
        return new String(bytes, StandardCharsets.UTF_8);
    }
}
