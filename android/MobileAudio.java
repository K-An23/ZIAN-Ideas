package dev.zian.ideas;

import android.media.AudioFormat;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.HashMap;
import java.util.Map;

/** Reads the audio track incrementally. Each submitted WAV is at most 50 seconds. */
final class MobileAudio {
    interface Sink { String submit(byte[] wav, int index) throws Exception; }

    static String transcribe(String url, Sink sink) throws Exception {
        MediaExtractor extractor = new MediaExtractor();
        MediaCodec decoder = null;
        try {
            Map<String, String> headers = new HashMap<>();
            headers.put("Referer", "https://www.bilibili.com/");
            headers.put("User-Agent", "Mozilla/5.0");
            extractor.setDataSource(url, headers);
            MediaFormat input = null;
            for (int i = 0; i < extractor.getTrackCount(); i++) {
                MediaFormat candidate = extractor.getTrackFormat(i);
                if (candidate.getString(MediaFormat.KEY_MIME).startsWith("audio/")) {
                    input = candidate;
                    extractor.selectTrack(i);
                    break;
                }
            }
            if (input == null) throw new IOException("视频中没有可读取的音轨");
            decoder = MediaCodec.createDecoderByType(input.getString(MediaFormat.KEY_MIME));
            decoder.configure(input, null, null, 0);
            decoder.start();
            boolean inputEnd = false, outputEnd = false;
            int sampleRate = 0, channels = 0, encoding = AudioFormat.ENCODING_PCM_16BIT, index = 0, idle = 0;
            ByteArrayOutputStream pcm = new ByteArrayOutputStream();
            StringBuilder transcript = new StringBuilder();
            MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
            while (!outputEnd) {
                if (Thread.currentThread().isInterrupted()) throw new IOException("转写已中止");
                boolean progressed = false;
                if (!inputEnd) {
                    int inIndex = decoder.dequeueInputBuffer(10000);
                    if (inIndex >= 0) {
                        ByteBuffer in = decoder.getInputBuffer(inIndex);
                        if (in == null) throw new IOException("音频解码器不可用");
                        in.clear();
                        int size = extractor.readSampleData(in, 0);
                        if (size < 0) {
                            decoder.queueInputBuffer(inIndex, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                            inputEnd = true;
                        } else {
                            decoder.queueInputBuffer(inIndex, 0, size, extractor.getSampleTime(), 0);
                            extractor.advance();
                        }
                        progressed = true;
                    }
                }
                int outIndex = decoder.dequeueOutputBuffer(info, 10000);
                if (outIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    MediaFormat format = decoder.getOutputFormat();
                    int rate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE);
                    int count = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
                    int enc = format.containsKey(MediaFormat.KEY_PCM_ENCODING) ? format.getInteger(MediaFormat.KEY_PCM_ENCODING) : AudioFormat.ENCODING_PCM_16BIT;
                    if (sampleRate != 0 && (rate != sampleRate || count != channels || enc != encoding)) throw new IOException("音频格式发生变化，无法继续转写");
                    if (rate != 8000 && rate != 16000 && rate != 22050 && rate != 24000 && rate != 32000 && rate != 44100 && rate != 48000)
                        throw new IOException("当前音频采样率暂不支持");
                    if (count < 1 || count > 2 || (enc != AudioFormat.ENCODING_PCM_16BIT && enc != AudioFormat.ENCODING_PCM_FLOAT))
                        throw new IOException("当前音频格式暂不支持");
                    sampleRate = rate; channels = count; encoding = enc; progressed = true;
                } else if (outIndex >= 0) {
                    ByteBuffer out = decoder.getOutputBuffer(outIndex);
                    if (out == null || (info.size > 0 && sampleRate == 0)) throw new IOException("音频解码格式不可用");
                    out.position(info.offset); out.limit(info.offset + info.size);
                    out.order(ByteOrder.nativeOrder());
                    int bytesPerSample = encoding == AudioFormat.ENCODING_PCM_FLOAT ? 4 : 2;
                    if (info.size > 0 && info.size % (channels * bytesPerSample) != 0) throw new IOException("音频数据不完整");
                    while (info.size > 0 && out.remaining() >= channels * bytesPerSample) {
                        short first;
                        if (encoding == AudioFormat.ENCODING_PCM_FLOAT) {
                            float value = out.getFloat();
                            first = (short) Math.round(Math.max(-1f, Math.min(1f, value)) * 32767f);
                            for (int c = 1; c < channels; c++) out.getFloat();
                        } else {
                            first = out.getShort();
                            for (int c = 1; c < channels; c++) out.getShort();
                        }
                        pcm.write(first & 255); pcm.write((first >>> 8) & 255);
                        if (pcm.size() == sampleRate * 2 * 50) {
                            transcript.append(sink.submit(wav(pcm.toByteArray(), sampleRate), ++index)).append('\n');
                            pcm.reset();
                        }
                    }
                    outputEnd = (info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0;
                    decoder.releaseOutputBuffer(outIndex, false);
                    progressed = true;
                }
                idle = progressed ? 0 : idle + 1;
                if (idle > 6000) throw new IOException("音频解码超时，请重试");
            }
            if (pcm.size() > 0) transcript.append(sink.submit(wav(pcm.toByteArray(), sampleRate), ++index)).append('\n');
            if (index == 0 || transcript.toString().trim().isEmpty()) throw new IOException("没有识别到语音，请检查音频或粘贴文字稿");
            return transcript.toString().trim();
        } finally {
            if (decoder != null) { try { decoder.stop(); } catch (Exception ignored) {} decoder.release(); }
            extractor.release();
        }
    }

    static byte[] wav(byte[] pcm, int sampleRate) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream(44 + pcm.length);
        out.write(new byte[] {'R','I','F','F'});
        little(out, 36 + pcm.length, 4);
        out.write(new byte[] {'W','A','V','E','f','m','t',' '});
        little(out, 16, 4); little(out, 1, 2); little(out, 1, 2);
        little(out, sampleRate, 4); little(out, sampleRate * 2, 4);
        little(out, 2, 2); little(out, 16, 2);
        out.write(new byte[] {'d','a','t','a'});
        little(out, pcm.length, 4); out.write(pcm);
        return out.toByteArray();
    }
    private static void little(ByteArrayOutputStream out, int value, int bytes) {
        for (int i = 0; i < bytes; i++) out.write((value >>> (8 * i)) & 255);
    }
}
