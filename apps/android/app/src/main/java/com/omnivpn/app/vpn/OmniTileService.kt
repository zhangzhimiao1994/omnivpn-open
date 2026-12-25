package com.omnivpn.app.vpn

import android.content.Intent
import android.net.VpnService
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import com.omnivpn.app.MainActivity
import com.omnivpn.app.core.AndroidCoreEngine

/**
 * Android 下拉控制中心快捷开关磁贴：
 * - 单击：直接使用上次连接过的节点后台一键连接 / 断开（无需打开 App）
 * - 长按：通过 AndroidManifest QS_TILE_PREFERENCES 直接打开 OmniVPN 主界面
 */
class OmniTileService : TileService() {
    override fun onStartListening() {
        super.onStartListening()
        refreshTile()
    }

    override fun onClick() {
        super.onClick()
        if (AndroidCoreEngine.isRunning) {
            val stopIntent = Intent(this, OmniVpnService::class.java).apply {
                action = OmniVpnService.ACTION_STOP
            }
            startService(stopIntent)
            refreshTile(false)
            return
        }

        val resumeIntent = OmniVpnService.buildResumeIntent(this)
        val needVpnPerm = VpnService.prepare(this) != null
        if (resumeIntent != null && !needVpnPerm) {
            // 直接使用上次节点后台静默拉起隧道，无需打开主界面
            startForegroundService(resumeIntent)
            refreshTile(true, OmniVpnService.getSavedNodeName(this))
        } else {
            // 首次尚未授权 VPN 权限或从未连接过节点时，打开 App（若已有上次节点则授权后自动连接）
            val openIntent = Intent(this, MainActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                if (resumeIntent != null) {
                    putExtra(MainActivity.EXTRA_AUTO_CONNECT_LAST, true)
                }
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                val pi = android.app.PendingIntent.getActivity(
                    this,
                    2,
                    openIntent,
                    android.app.PendingIntent.FLAG_UPDATE_CURRENT or android.app.PendingIntent.FLAG_IMMUTABLE,
                )
                startActivityAndCollapse(pi)
            } else {
                @Suppress("DEPRECATION")
                startActivityAndCollapse(openIntent)
            }
        }
    }

    private fun refreshTile(
        running: Boolean = AndroidCoreEngine.isRunning,
        overrideNodeName: String? = null,
    ) {
        val tile = qsTile ?: return
        tile.label = "OmniVPN"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            tile.subtitle = if (running) {
                overrideNodeName?.takeIf { it.isNotBlank() } ?: AndroidCoreEngine.activeNodeName
            } else {
                OmniVpnService.getSavedNodeName(this)?.let { "点击连接 $it" } ?: "未连接"
            }
        }
        tile.state = if (running) Tile.STATE_ACTIVE else Tile.STATE_INACTIVE
        tile.updateTile()
    }
}
