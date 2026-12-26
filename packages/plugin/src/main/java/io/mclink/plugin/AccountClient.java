package io.mclink.plugin;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Talks to the MCLink account service. Only two endpoints are needed:
 *
 * <ul>
 *   <li>{@code POST /api/mc/verify} — is this player name registered?</li>
 *   <li>{@code GET /api/public/config} — site name / public URL for player-facing messages.</li>
 * </ul>
 */
final class AccountClient {

    private final HttpClient http = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(5))
            .followRedirects(HttpClient.Redirect.NORMAL)
            .build();

    private final String baseUrl;
    private final String serverKey;
    private final Duration timeout;
    private final long cacheTtlMillis;

    private final Map<String, CacheEntry> cache = new ConcurrentHashMap<>();

    AccountClient(String baseUrl, String serverKey, Duration timeout, long cacheTtlMillis) {
        this.baseUrl = trimTrailingSlash(baseUrl);
        this.serverKey = serverKey;
        this.timeout = timeout;
        this.cacheTtlMillis = cacheTtlMillis;
    }

    static String trimTrailingSlash(String value) {
        String result = value.trim();
        while (result.endsWith("/")) {
            result = result.substring(0, result.length() - 1);
        }
        return result;
    }

    record CacheEntry(boolean registered, String uuid, long expiresAt) {
    }

    record VerifyResult(boolean registered, String uuid) {
    }

    VerifyResult verify(String username) {
        String key = username.toLowerCase(java.util.Locale.ROOT);
        CacheEntry cached = cache.get(key);
        long now = System.currentTimeMillis();
        if (cached != null && cached.expiresAt() > now) {
            return new VerifyResult(cached.registered(), cached.uuid());
        }

        JsonObject body = new JsonObject();
        body.addProperty("username", username);

        HttpRequest request = HttpRequest.newBuilder()
                .uri(URI.create(baseUrl + "/api/mc/verify"))
                .timeout(timeout)
                .header("Content-Type", "application/json; charset=utf-8")
                .header("x-server-key", serverKey)
                .POST(HttpRequest.BodyPublishers.ofString(body.toString(), StandardCharsets.UTF_8))
                .build();

        try {
            HttpResponse<String> response = http.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            if (response.statusCode() == 401) {
                throw new AccountServiceException("服务器密钥不正确，请检查 config.yml 中的 server-key");
            }
            if (response.statusCode() != 200) {
                throw new AccountServiceException("验证接口返回 HTTP " + response.statusCode());
            }
            JsonObject json = JsonParser.parseString(response.body()).getAsJsonObject();
            boolean registered = json.has("registered") && json.get("registered").getAsBoolean();
            String uuid = json.has("uuid") && !json.get("uuid").isJsonNull() ? json.get("uuid").getAsString() : null;
            cache.put(key, new CacheEntry(registered, uuid, now + (registered ? cacheTtlMillis : Math.min(cacheTtlMillis, 15_000L))));
            return new VerifyResult(registered, uuid);
        } catch (AccountServiceException error) {
            throw error;
        } catch (Exception error) {
            throw new AccountServiceException("无法连接认证服务：" + error.getMessage(), error);
        }
    }

    /** 读取站点公开配置，失败时返回 null（不阻塞登录） */
    JsonObject publicConfig() {
        HttpRequest request = HttpRequest.newBuilder()
                .uri(URI.create(baseUrl + "/api/public/config"))
                .timeout(timeout)
                .GET()
                .build();
        try {
            HttpResponse<String> response = http.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            if (response.statusCode() != 200) {
                return null;
            }
            return JsonParser.parseString(response.body()).getAsJsonObject();
        } catch (Exception error) {
            return null;
        }
    }

    void clearCache() {
        cache.clear();
    }

    static final class AccountServiceException extends RuntimeException {
        AccountServiceException(String message) {
            super(message);
        }

        AccountServiceException(String message, Throwable cause) {
            super(message, cause);
        }
    }
}
