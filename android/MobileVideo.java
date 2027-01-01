package dev.zian.ideas;

import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.*;
import java.util.regex.*;
import javax.net.ssl.HttpsURLConnection;
import org.json.*;

final class MobileVideo {
    private final WebView view;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private volatile boolean closed;
    private volatile String result = "";
    private final java.util.Map<String, String> recognized = new java.util.HashMap<>();
    MobileVideo(WebView view) { this.view = view; }
    void close() { closed = true; worker.shutdownNow(); }
    @JavascriptInterface public String take() { String value = result; result = ""; return value; }

    private void progress(String message) {
        view.post(() -> { if (!closed) view.evaluateJavascript("window.videoProgress && window.videoProgress(" + JSONObject.quote(message) + ")", null); });
    }

    private String recognize(byte[] wav, int index, String key) throws Exception {
        if (wav.length > 8 * 1024 * 1024) throw new IOException("音频分段超过 DeepSeek 的大小限制");
        byte[] digest = java.security.MessageDigest.getInstance("SHA-256").digest(wav);
        String hash = android.util.Base64.encodeToString(digest, android.util.Base64.NO_WRAP);
        if (recognized.containsKey(hash)) return recognized.get(hash);
        progress("正在转写第 " + index + " 段音频，每段约 50 秒…");
        String boundary = "zian" + java.util.UUID.randomUUID().toString().replace("-", "");
        byte[] begin = ("--" + boundary + "\r\nContent-Disposition: form-data; name=\"file\"; filename=\"audio.wav\"\r\nContent-Type: audio/wav\r\n\r\n").getBytes(StandardCharsets.UTF_8);
        byte[] end = ("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8);
        for (int attempt = 0; attempt < 3; attempt++) {
            HttpsURLConnection c = (HttpsURLConnection) new URL("https://api.deepseek.com/v1/tools/asr").openConnection();
            try {
                c.setInstanceFollowRedirects(false); c.setConnectTimeout(20000); c.setReadTimeout(180000);
                c.setRequestMethod("POST"); c.setDoOutput(true);
                c.setRequestProperty("Authorization", "Bearer " + key);
                c.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + boundary);
                c.setFixedLengthStreamingMode(begin.length + wav.length + end.length);
                try (OutputStream out = c.getOutputStream()) { out.write(begin); out.write(wav); out.write(end); }
                int status = c.getResponseCode();
                if ((status == 429 || status == 503 || status == 504) && attempt < 2) {
                    Thread.sleep(1500L * (attempt + 1));
                    continue;
                }
                if (status < 200 || status >= 300) throw new IOException("语音转写失败（HTTP " + status + "），第 " + index + " 段未完成");
                ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                try (InputStream in = c.getInputStream()) {
                    byte[] buffer = new byte[4096]; int n;
                    while ((n = in.read(buffer)) != -1) {
                        if (bytes.size() + n > 1024 * 1024) throw new IOException("转写响应过大");
                        bytes.write(buffer, 0, n);
                    }
                }
                String text = new JSONObject(bytes.toString("UTF-8")).getString("text");
                recognized.put(hash, text);
                return text;
            } finally { c.disconnect(); }
        }
        throw new IOException("语音服务繁忙，请重试");
    }

    private String audioTranscript(String bvid, long cid, String key) throws Exception {
        progress("未获取到字幕，正在读取 B 站音频…");
        JSONObject info = new JSONObject(request("https://api.bilibili.com/x/player/playurl?bvid=" + bvid + "&cid=" + cid + "&qn=16&fnval=16&fourk=1", null, null));
        JSONObject data = info.optJSONObject("data");
        JSONObject dash = data == null ? null : data.optJSONObject("dash");
        JSONArray audio = dash == null ? null : dash.optJSONArray("audio");
        if (info.optInt("code", -1) != 0 || audio == null || audio.length() == 0)
            throw new IOException("无法获取该视频的音频，可能需要登录或视频受限。可粘贴文字稿重试");
        JSONObject selected = audio.getJSONObject(0);
        for (int i = 1; i < audio.length(); i++) {
            JSONObject candidate = audio.getJSONObject(i);
            if (candidate.optInt("bandwidth", Integer.MAX_VALUE) < selected.optInt("bandwidth", Integer.MAX_VALUE)) selected = candidate;
        }
        String url = selected.optString("baseUrl", selected.optString("base_url"));
        URL parsed = new URL(url);
        String host = parsed.getHost().toLowerCase(java.util.Locale.ROOT);
        if (!"https".equals(parsed.getProtocol()) || !(host.endsWith(".bilivideo.com") || host.endsWith(".bilivideo.cn")))
            throw new IOException("B 站返回了不支持的音频地址");
        return MobileAudio.transcribe(url, (wav, index) -> recognize(wav, index, key));
    }

    @JavascriptInterface public void generate(String link, String title, String key, String supplied) {
        if (closed) return;
        worker.execute(() -> {
            String error = "";
            try { result = generateNote(link, title, key, supplied); }
            catch (Exception ex) { error = ex.getMessage() == null ? "请求失败，请重试" : ex.getMessage(); }
            final String message = error;
            view.post(() -> { if (!closed) view.evaluateJavascript("window.finishVideo(" + JSONObject.quote(message) + ")", null); });
        });
    }

    private String request(String address, JSONObject body, String key) throws Exception {
        URL url = new URL(address);
        String host = url.getHost().toLowerCase(java.util.Locale.ROOT);
        if (!"https".equals(url.getProtocol()) || !(host.equals("api.bilibili.com") ||
            host.equals("api.deepseek.com") || host.equals("aisubtitle.hdslb.com") ||
            host.equals("i0.hdslb.com") || host.equals("i1.hdslb.com") || host.equals("i2.hdslb.com"))) throw new IOException("字幕地址不受支持");
        HttpsURLConnection c = (HttpsURLConnection) url.openConnection();
        try {
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(20000); c.setReadTimeout(180000);
            c.setRequestProperty("User-Agent", "Mozilla/5.0");
            if (host.equals("api.bilibili.com")) c.setRequestProperty("Referer", "https://www.bilibili.com/");
            if (body != null) {
                c.setRequestMethod("POST"); c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/json");
                c.setRequestProperty("Authorization", "Bearer " + key);
                byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
                c.setFixedLengthStreamingMode(bytes.length);
                try (OutputStream out = c.getOutputStream()) { out.write(bytes); }
            }
            int status = c.getResponseCode();
            if (status < 200 || status >= 300) throw new IOException((body == null ? "获取视频信息" : "DeepSeek 请求") + "失败（HTTP " + status + "）");
            try (InputStream in = c.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                byte[] buf = new byte[8192]; int n;
                while ((n = in.read(buf)) != -1) {
                    if (out.size() + n > 8 * 1024 * 1024) throw new IOException("返回内容过大");
                    out.write(buf, 0, n);
                }
                return out.toString("UTF-8");
            }
        } finally { c.disconnect(); }
    }

    private String generateNote(String link, String title, String key, String supplied) throws Exception {
        Matcher m = Pattern.compile("^https://www\\.bilibili\\.com/video/(BV[0-9A-Za-z]+|av[0-9]+)(?:/)?(?:\\?p=([0-9]+))?$", Pattern.CASE_INSENSITIVE).matcher(link);
        if (!m.matches()) throw new IOException("请填写 B 站视频完整链接");
        if (key == null || key.trim().isEmpty() || key.contains("\n") || key.contains("\r")) throw new IOException("请填写 DeepSeek API 密钥");
        String id = m.group(1), part = m.group(2);
        String param = id.toLowerCase(java.util.Locale.ROOT).startsWith("bv") ? "bvid=" + id : "aid=" + id.substring(2);
        JSONObject info = new JSONObject(request("https://api.bilibili.com/x/web-interface/view?" + param, null, null));
        if (info.optInt("code", -1) != 0) throw new IOException("B 站视频信息不可用，请检查链接");
        JSONObject data = info.getJSONObject("data");
        JSONArray pages = data.getJSONArray("pages");
        int index = part == null ? 0 : Integer.parseInt(part) - 1;
        if (index < 0 || index >= pages.length()) throw new IOException("视频分 P 不存在");
        String transcript = supplied == null ? "" : supplied.trim();
        if (transcript.isEmpty()) {
          try {
            JSONObject player = new JSONObject(request("https://api.bilibili.com/x/player/v2?bvid=" + data.getString("bvid") + "&cid=" + pages.getJSONObject(index).getLong("cid"), null, null));
            JSONObject sub = player.optJSONObject("data");
            sub = sub == null ? null : sub.optJSONObject("subtitle");
            JSONArray tracks = sub == null ? null : sub.optJSONArray("subtitles");
            if (tracks == null || tracks.length() == 0) throw new IOException("未获取到字幕");
            JSONObject selected = tracks.getJSONObject(0);
            for (int i=0; i<tracks.length(); i++) if (tracks.getJSONObject(i).optString("lan").startsWith("zh")) { selected = tracks.getJSONObject(i); break; }
            String source = selected.getString("subtitle_url");
            if (source.startsWith("//")) source = "https:" + source;
            JSONArray lines = new JSONObject(request(source, null, null)).getJSONArray("body");
            StringBuilder text = new StringBuilder();
            for (int i=0; i<lines.length(); i++) text.append(lines.getJSONObject(i).optString("content")).append('\n');
            transcript = text.toString().trim();
          } catch (Exception ignored) {
            transcript = "";
          }
          if (transcript.isEmpty()) transcript = audioTranscript(data.getString("bvid"), pages.getJSONObject(index).getLong("cid"), key.trim());
        }
        if (transcript.isEmpty()) throw new IOException("字幕为空，请粘贴文字稿后重试");
        if (transcript.length() > 100000) throw new IOException("文字稿超过 10 万字符，请分段整理");
        progress("转写完成，正在整理笔记…");
        JSONObject system = new JSONObject().put("role", "system").put("content", "根据提供的视频文字稿整理成准确完整的中文 Markdown 笔记。忠于原文，保留关键细节，不编造。");
        JSONObject user = new JSONObject().put("role", "user").put("content", "视频标题：" + data.optString("title") + "\n分集：" + pages.getJSONObject(index).optString("part") + "\n文字稿：\n" + transcript);
        JSONObject payload = new JSONObject().put("model", "deepseek-chat").put("messages", new JSONArray().put(system).put(user)).put("stream", false);
        JSONObject response = new JSONObject(request("https://api.deepseek.com/chat/completions", payload, key.trim()));
        JSONObject choice = response.getJSONArray("choices").getJSONObject(0);
        if ("length".equals(choice.optString("finish_reason"))) throw new IOException("模型输出被截断，请缩短文字稿后重试");
        String content = choice.getJSONObject("message").optString("content").trim();
        if (content.isEmpty()) throw new IOException("模型没有返回内容，请重试");
        return "来源：" + link + "\n\n" + content;
    }
}
