package com.omnivpn.app.vpn

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.VpnService
import android.os.Build

/**
 * Android 开机自启广播接收器
 * 仅在用户于设置页开启「开机自动启动」且已授权 VPN 权限、并存在历史连接配置时静默恢复上次连接
 */
class OmniBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        if (action != Intent.ACTION_BOOT_COMPLETED && action != Intent.ACTION_LOCKED_BOOT_COMPLETED) {
            return
        }
        if (!OmniVpnService.isAutoStartEnabled(context)) return
        if (VpnService.prepare(context) != null) return
        val resumeIntent = OmniVpnService.buildResumeIntent(context) ?: return
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(resumeIntent)
            } else {
                context.startService(resumeIntent)
            }
        }
    }
}
