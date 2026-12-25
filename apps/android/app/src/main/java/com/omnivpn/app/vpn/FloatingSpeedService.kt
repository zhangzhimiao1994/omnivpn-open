package com.omnivpn.app.vpn

import android.app.Service
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.TextView
import com.omnivpn.app.MainActivity
import com.omnivpn.app.core.AndroidCoreEngine
import kotlin.math.abs

/**
 * Android 实时网速悬浮窗服务
 * - 持久化用户开启意愿与拖动坐标（SharedPreferences），一次开启授权后重启 App、切后台或重连 VPN 均自动常驻
 * - 可自由拖动、半透明深色胶囊，实时显示 ↓下行 / ↑上行速率与连接状态，轻点可回到主界面
 */
class FloatingSpeedService : Service() {
    companion object {
        private const val PREFS_NAME = "omnivpn_prefs"
        private const val KEY_FLOATING_ENABLED = "floating_enabled"
        private const val KEY_FLOATING_X = "floating_x"
        private const val KEY_FLOATING_Y = "floating_y"

        @Volatile
        var isShowing: Boolean = false
            private set

        @Volatile
        var onStateChangedListener: ((Boolean) -> Unit)? = null

        fun isEnabledPref(ctx: Context): Boolean {
            return ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getBoolean(KEY_FLOATING_ENABLED, false)
        }

        fun setEnabledPref(ctx: Context, enabled: Boolean) {
            ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .putBoolean(KEY_FLOATING_ENABLED, enabled)
                .apply()
        }

        /** 根据持久化设置与悬浮窗权限自动同步启动/停止悬浮窗 */
        fun syncWithPreference(ctx: Context): Boolean {
            val want = isEnabledPref(ctx)
            val canDraw = Settings.canDrawOverlays(ctx)
            if (want && canDraw) {
                if (!isShowing) {
                    runCatching { ctx.startService(Intent(ctx, FloatingSpeedService::class.java)) }
                }
                return true
            }
            if (!want && isShowing) {
                runCatching { ctx.stopService(Intent(ctx, FloatingSpeedService::class.java)) }
                return false
            }
            return isShowing
        }
    }

    private var windowManager: WindowManager? = null
    private var overlayView: TextView? = null
    private var layoutParams: WindowManager.LayoutParams? = null
    private val handler = Handler(Looper.getMainLooper())

    private val ticker = object : Runnable {
        override fun run() {
            val tv = overlayView ?: return
            if (AndroidCoreEngine.isRunning) {
                val st = AndroidCoreEngine.getTrafficStats()
                val down = OmniVpnService.formatRate(st.optLong("downBytesPerSec", 0L))
                val up = OmniVpnService.formatRate(st.optLong("upBytesPerSec", 0L))
                tv.text = "● ↓$down  ↑$up"
                tv.setTextColor(Color.parseColor("#67E8F9"))
            } else {
                tv.text = "○ OmniVPN 未连接"
                tv.setTextColor(Color.parseColor("#94A3B8"))
            }
            handler.postDelayed(this, 1000L)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        return START_STICKY
    }

    override fun onCreate() {
        super.onCreate()
        if (!Settings.canDrawOverlays(this)) {
            stopSelf()
            return
        }
        windowManager = getSystemService(WINDOW_SERVICE) as WindowManager

        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val savedX = prefs.getInt(KEY_FLOATING_X, 24)
        val savedY = prefs.getInt(KEY_FLOATING_Y, 220)

        val bg = GradientDrawable().apply {
            setColor(Color.parseColor("#D90F172A"))
            cornerRadius = 40f
            setStroke(2, Color.parseColor("#6622D3EE"))
        }

        val tv = TextView(this).apply {
            text = "○ OmniVPN"
            textSize = 11f
            setTextColor(Color.parseColor("#67E8F9"))
            setPadding(24, 12, 24, 12)
            background = bg
        }

        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }

        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            type,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
            PixelFormat.TRANSLUCENT,
        ).apply {
            gravity = Gravity.TOP or Gravity.START
            x = savedX
            y = savedY
        }

        var initX = 0
        var initY = 0
        var downX = 0f
        var downY = 0f
        var moved = false

        tv.setOnTouchListener { _: View, event: MotionEvent ->
            when (event.action) {
                MotionEvent.ACTION_DOWN -> {
                    initX = params.x
                    initY = params.y
                    downX = event.rawX
                    downY = event.rawY
                    moved = false
                    true
                }
                MotionEvent.ACTION_MOVE -> {
                    val dx = (event.rawX - downX).toInt()
                    val dy = (event.rawY - downY).toInt()
                    if (abs(dx) > 8 || abs(dy) > 8) moved = true
                    params.x = initX + dx
                    params.y = initY + dy
                    runCatching { windowManager?.updateViewLayout(tv, params) }
                    true
                }
                MotionEvent.ACTION_UP -> {
                    if (moved) {
                        prefs.edit()
                            .putInt(KEY_FLOATING_X, params.x)
                            .putInt(KEY_FLOATING_Y, params.y)
                            .apply()
                    } else {
                        val open = Intent(this, MainActivity::class.java).apply {
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                        }
                        runCatching { startActivity(open) }
                    }
                    true
                }
                else -> false
            }
        }

        overlayView = tv
        layoutParams = params
        runCatching {
            windowManager?.addView(tv, params)
            isShowing = true
            runCatching { onStateChangedListener?.invoke(true) }
            handler.post(ticker)
        }
    }

    override fun onDestroy() {
        handler.removeCallbacks(ticker)
        overlayView?.let { v -> runCatching { windowManager?.removeView(v) } }
        overlayView = null
        isShowing = false
        runCatching { onStateChangedListener?.invoke(false) }
        super.onDestroy()
    }
}
