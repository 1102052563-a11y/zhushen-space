package app.zhushen.lunhui;

import android.content.res.AssetManager;
import android.util.Base64;
import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.PublicKey;
import java.security.Signature;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.json.JSONObject;

/** 清单和 ZIP 不信任本地缓存。每次使用前都从签名和文件内容重新验证。 */
final class ContentPatch {
    static final int MAX_MANIFEST = 64 * 1024;
    static final int MAX_ARCHIVE = 96 * 1024 * 1024;
    private static final int MAX_EXPANDED = 192 * 1024 * 1024;
    private static final int MAX_ENTRIES = 4096;
    final byte[] document;
    final int revision;
    final int size;
    final String sha256;
    final String notes;

    private ContentPatch(byte[] document, JSONObject body, String shell) {
        this.document = document;
        if (!Integer.valueOf(1).equals(body.opt("schema")) || !"android".equals(body.opt("platform"))
                || !shell.equals(body.opt("shell")) || !(body.opt("revision") instanceof Integer)
                || !(body.opt("size") instanceof Integer) || !(body.opt("notes") instanceof String)
                || !(body.opt("sha256") instanceof String)) {
            throw new SecurityException("补丁清单格式或客户端版本不匹配");
        }
        revision = body.optInt("revision");
        size = body.optInt("size");
        sha256 = body.optString("sha256");
        notes = body.optString("notes");
        if (revision <= 0 || size <= 0 || size > MAX_ARCHIVE || !sha256.matches("[a-f0-9]{64}")) {
            throw new SecurityException("补丁版本、大小或摘要无效");
        }
    }

    static ContentPatch verify(byte[] document, PublicKey key, String shell) {
        try {
            if (document.length > MAX_MANIFEST) throw new IOException();
            JSONObject envelope = new JSONObject(new String(document, StandardCharsets.UTF_8));
            byte[] payload = decode(envelope.getString("payload"));
            Signature verifier = Signature.getInstance("SHA256withRSA");
            verifier.initVerify(key);
            verifier.update(payload);
            if (!verifier.verify(decode(envelope.getString("signature")))) throw new IOException();
            return new ContentPatch(document, new JSONObject(new String(payload, StandardCharsets.UTF_8)), shell);
        } catch (SecurityException e) {
            throw e;
        } catch (Exception e) {
            throw new SecurityException("补丁签名或清单校验失败", e);
        }
    }

    private static byte[] decode(String text) {
        byte[] decoded = Base64.decode(text, Base64.NO_WRAP);
        if (!Base64.encodeToString(decoded, Base64.NO_WRAP).equals(text)) {
            throw new SecurityException("补丁清单编码无效");
        }
        return decoded;
    }

    static byte[] read(InputStream source, int limit) throws IOException {
        try (InputStream in = source; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            copy(in, out, new byte[8192], limit);
            return out.toByteArray();
        }
    }

    private static int copy(InputStream in, OutputStream out, byte[] buffer, int remaining) throws IOException {
        int length = 0;
        for (int n; (n = in.read(buffer)) != -1;) {
            if (remaining < n) throw new SecurityException("补丁超过允许大小");
            out.write(buffer, 0, n);
            length += n;
            remaining -= n;
        }
        return length;
    }

    void verifyArchive(File file) throws Exception {
        if (file.length() != size) throw new SecurityException("补丁文件大小不匹配");
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        byte[] buffer = new byte[65536];
        try (InputStream in = new FileInputStream(file)) {
            for (int n; (n = in.read(buffer)) != -1;) digest.update(buffer, 0, n);
        }
        StringBuilder hex = new StringBuilder();
        for (byte b : digest.digest()) hex.append(String.format(Locale.ROOT, "%02x", b & 0xff));
        if (!sha256.contentEquals(hex)) throw new SecurityException("补丁文件摘要校验失败");
    }

    void saveArchive(InputStream in, File file) throws Exception {
        try (FileOutputStream out = new FileOutputStream(file)) {
            copy(in, out, new byte[65536], size);
            out.getFD().sync();
        }
        verifyArchive(file);
    }

    private static File destination(File root, String name) throws IOException {
        if (name.isEmpty() || name.length() > 1024 || name.matches("(?s).*[\\\\:%?#\\p{Cc}].*")) {
            throw new SecurityException("补丁文件名无效");
        }
        String[] parts = name.split("/", -1);
        if (parts.length > 32) throw new SecurityException("补丁目录过深");
        for (String part : parts) {
            if (part.isEmpty() || part.startsWith(".") || part.trim().isEmpty()) {
                throw new SecurityException("补丁路径无效");
            }
        }
        String first = parts[0].toLowerCase(Locale.ROOT);
        if (first.startsWith("_capacitor_") || first.startsWith("capacitor.") || first.startsWith("cordova")
                || first.equals("native-bridge.js") || first.equals("plugins")
                || name.toLowerCase(Locale.ROOT).matches(".*\\.(dex|apk|jar|class|so)$")) {
            throw new SecurityException("补丁不能替换原生组件");
        }
        File file = new File(root, name);
        if (!file.getCanonicalPath().equals(root.getCanonicalPath() + "/" + name)) {
            throw new SecurityException("补丁含越界路径");
        }
        return file;
    }

    /** 仅展开当前发行的累积差异，未覆盖文件一律来自 APK，绝不继承上一份补丁。 */
    void assemble(File archive, File root, AssetManager assets) throws Exception {
        verifyArchive(archive);
        if (!root.mkdir()) throw new IOException("无法创建资源目录");
        byte[] buffer = new byte[65536];
        Set<String> names = new HashSet<>();
        int remaining = MAX_EXPANDED;
        try (ZipInputStream zip = new ZipInputStream(new BufferedInputStream(new FileInputStream(archive)))) {
            for (ZipEntry entry; (entry = zip.getNextEntry()) != null;) {
                String name = entry.getName();
                if (entry.isDirectory() || !names.add(name) || names.size() > MAX_ENTRIES || entry.getSize() > remaining) {
                    throw new SecurityException("补丁目录、文件数量或展开大小无效");
                }
                File target = destination(root, name);
                File parent = target.getParentFile();
                if (!parent.isDirectory() && !parent.mkdirs()) throw new IOException("无法创建补丁目录");
                if (!target.createNewFile()) throw new SecurityException("补丁中存在重复文件");
                try (FileOutputStream out = new FileOutputStream(target)) {
                    remaining -= copy(zip, out, buffer, remaining);
                }
                zip.closeEntry();
            }
        }
        if (!names.contains("index.html") || new File(root, "index.html").length() == 0) {
            throw new SecurityException("补丁缺少入口页面");
        }
        copyAssets(assets, "public", root, buffer);
    }

    private static void copyAssets(AssetManager assets, String path, File target, byte[] buffer) throws IOException {
        String[] children = assets.list(path);
        if (children != null && children.length > 0) {
            if (!target.isDirectory() && !target.mkdir()) throw new IOException("资源目录冲突");
            for (String child : children) copyAssets(assets, path + "/" + child, new File(target, child), buffer);
        } else if (!target.isFile()) {
            try (InputStream in = assets.open(path); OutputStream out = new FileOutputStream(target)) {
                copy(in, out, buffer, Integer.MAX_VALUE);
            }
        }
    }
}
