package io.mclink.plugin;

import org.bukkit.ChatColor;
import org.bukkit.command.Command;
import org.bukkit.command.CommandSender;
import org.bukkit.configuration.file.FileConfiguration;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.player.AsyncPlayerPreLoginEvent;
import org.bukkit.plugin.java.JavaPlugin;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.logging.Level;

/**
 * MCLink 注册闸门：玩家进服时向 MCLink 账号服务确认这个角色名是否已注册。
 *
 * <p>真正的身份认证由 authlib-injector + Yggdrasil 完成（server.properties 里 online-mode=true）。
 * 这个插件补的是另一层：让没注册过的玩家在进服阶段就收到「去哪注册」的明确提示，
 * 而不是看到一个看不懂的登录失败。</p>
 */
public final class MCLinkPlugin extends JavaPlugin implements Listener {

    private volatile AccountClient client;
    private volatile boolean failOpen;
    private volatile String serviceName;
    private volatile List<String> kickMessageTemplate;

    @Override
    public void onEnable() {
        saveDefaultConfig();
        reloadSettings();
        getServer().getPluginManager().registerEvents(this, this);
        getLogger().info("MCLink 注册校验已启用，认证服务：" + getConfig().getString("api-url"));
    }

    @Override
    public void onDisable() {
        client = null;
    }

    private void reloadSettings() {
        reloadConfig();
        FileConfiguration config = getConfig();
        String apiUrl = AccountClient.trimTrailingSlash(config.getString("api-url", "http://127.0.0.1:8787"));
        String serverKey = config.getString("server-key", "");
        long timeoutMs = config.getLong("timeout-ms", 5000L);
        long cacheSeconds = config.getLong("cache-seconds", 300L);
        this.failOpen = config.getBoolean("fail-open", false);
        this.serviceName = config.getString("service-name", "本站");
        List<String> lines = config.getStringList("kick-message");
        this.kickMessageTemplate = lines.isEmpty() ? defaultLines() : lines;

        if (serverKey.isBlank()) {
            getLogger().warning("config.yml 中的 server-key 为空：请从站点管理面板「部署与接入」复制服务器密钥。");
        }
        this.client = new AccountClient(apiUrl, serverKey, Duration.ofMillis(Math.max(500L, timeoutMs)), Math.max(0L, cacheSeconds) * 1000L);
    }

    private static List<String> defaultLines() {
        List<String> lines = new ArrayList<>();
        lines.add("&c你需要先注册账号才能进入本服务器");
        lines.add("");
        lines.add("&7注册步骤：");
        lines.add("&f1. &7打开 &b{site}&7 注册账号");
        lines.add("&f2. &7或在 &b{launcher}&7 里用「打开浏览器登录」完成注册");
        lines.add("&f3. &7注册成功后重启游戏再进服");
        lines.add("");
        lines.add("&8你的角色名：&f{player}");
        return lines;
    }

    @EventHandler(priority = EventPriority.LOWEST)
    public void onPreLogin(AsyncPlayerPreLoginEvent event) {
        AccountClient active = this.client;
        if (active == null) {
            return;
        }

        String name = event.getName();
        AccountClient.VerifyResult result;
        try {
            result = active.verify(name);
        } catch (AccountClient.AccountServiceException error) {
            getLogger().log(Level.WARNING, "认证服务不可用（" + name + "）：" + error.getMessage());
            if (failOpen) {
                return;
            }
            event.disallow(AsyncPlayerPreLoginEvent.Result.KICK_OTHER, colorLines("&c认证服务暂时不可用\n&7请稍后再试，或联系服主。"));
            return;
        }

        if (result.registered()) {
            return;
        }

        String message = renderKickMessage(name);
        getLogger().info("拒绝未注册玩家 " + name + " 进入服务器");
        event.disallow(AsyncPlayerPreLoginEvent.Result.KICK_OTHER, message);
    }

    /** 缓存的站点名可能还没加载出来，这里按需拉一次 */
    private String renderKickMessage(String playerName) {
        String site = "本站";
        String launcher = "MCLink 启动器";

        AccountClient active = this.client;
        if (active != null) {
            com.google.gson.JsonObject config = active.publicConfig();
            if (config != null) {
                if (config.has("server") && config.get("server").isJsonObject()) {
                    com.google.gson.JsonObject server = config.getAsJsonObject("server");
                    if (server.has("publicUrl")) {
                        site = server.get("publicUrl").getAsString();
                    }
                }
                if (config.has("branding") && config.get("branding").isJsonObject()) {
                    com.google.gson.JsonObject branding = config.getAsJsonObject("branding");
                    if (branding.has("launcherName")) {
                        launcher = branding.get("launcherName").getAsString();
                    }
                }
            }
        }

        List<String> rendered = new ArrayList<>(kickMessageTemplate.size());
        for (String line : kickMessageTemplate) {
            rendered.add(line
                    .replace("{site}", site)
                    .replace("{launcher}", launcher)
                    .replace("{player}", playerName)
                    .replace("{service}", this.serviceName));
        }
        return colorLines(String.join("\n", rendered));
    }

    private static String colorLines(String text) {
        return ChatColor.translateAlternateColorCodes('&', text);
    }

    @Override
    public boolean onCommand(CommandSender sender, Command command, String label, String[] args) {
        if (!command.getName().equalsIgnoreCase("mclink")) {
            return false;
        }
        if (!sender.hasPermission("mclink.admin")) {
            sender.sendMessage(ChatColor.RED + "你没有权限使用这个命令。");
            return true;
        }
        if (args.length == 0) {
            sender.sendMessage(ChatColor.AQUA + "MCLink " + getDescription().getVersion() + ChatColor.GRAY
                    + " | /mclink reload · /mclink check <玩家名>");
            return true;
        }
        switch (args[0].toLowerCase(java.util.Locale.ROOT)) {
            case "reload" -> {
                reloadSettings();
                sender.sendMessage(ChatColor.GREEN + "配置已重新加载。");
            }
            case "check" -> {
                if (args.length < 2) {
                    sender.sendMessage(ChatColor.RED + "用法：/mclink check <玩家名>");
                    return true;
                }
                AccountClient active = this.client;
                if (active == null) {
                    sender.sendMessage(ChatColor.RED + "插件尚未初始化。");
                    return true;
                }
                String target = args[1];
                getServer().getScheduler().runTaskAsynchronously(this, () -> {
                    try {
                        AccountClient.VerifyResult result = active.verify(target);
                        String msg = result.registered()
                                ? ChatColor.GREEN + target + " 已注册" + (result.uuid() == null ? "" : "（UUID " + result.uuid() + "）")
                                : ChatColor.YELLOW + target + " 尚未注册。";
                        getServer().getScheduler().runTask(this, () -> sender.sendMessage(msg));
                    } catch (AccountClient.AccountServiceException error) {
                        String msg = ChatColor.RED + "查询失败：" + error.getMessage();
                        getServer().getScheduler().runTask(this, () -> sender.sendMessage(msg));
                    }
                });
            }
            default -> sender.sendMessage(ChatColor.RED + "未知子命令，可用：reload / check");
        }
        return true;
    }
}
