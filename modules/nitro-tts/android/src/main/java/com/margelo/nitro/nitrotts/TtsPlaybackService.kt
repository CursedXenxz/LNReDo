package com.margelo.nitro.nitrotts

import android.app.Notification
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

internal class TtsPlaybackService : Service() {
    private var mediaNotification: TtsMediaNotification? = null
    private var removeSnapshotListener: (() -> Unit)? = null

    override fun onCreate() {
        super.onCreate()
        // Android 12 kills the process if startForeground() is not called
        // within a few seconds of startForegroundService(). That call must
        // therefore be the first thing onCreate does, with a notification
        // that costs nothing to build: no media session, no snapshot, no
        // package-manager lookup. The full media notification replaces it
        // immediately afterwards.
        goForeground(minimalNotification())
        try {
            val notification = TtsMediaNotification(this)
            mediaNotification = notification
            goForeground(notification.build(TtsPlaybackStore.snapshot()))
            removeSnapshotListener = TtsPlaybackStore.addSnapshotListener(
                notification::notify,
            )
        } catch (error: Throwable) {
            // The service is already foreground with the minimal
            // notification; losing the rich controls must not crash it.
            Log.w(TAG, "Media notification setup failed", error)
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // A service (re)started without onCreate running first in this
        // process still owes the system a startForeground() call.
        if (!foregroundStarted) {
            goForeground(minimalNotification())
        }
        when (intent?.action) {
            ACTION_PLAY -> TtsPlaybackStore.play()
            ACTION_PAUSE -> TtsPlaybackStore.pause()
            ACTION_STOP -> TtsPlaybackStore.stop()
            ACTION_PREVIOUS -> TtsPlaybackStore.skipPrevious()
            ACTION_NEXT -> TtsPlaybackStore.skipNext()
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        removeSnapshotListener?.invoke()
        removeSnapshotListener = null
        mediaNotification?.release()
        mediaNotification = null
        foregroundStarted = false
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun goForeground(notification: Notification) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK,
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
        foregroundStarted = true
    }

    private fun minimalNotification(): Notification {
        TtsMediaNotification.ensureChannel(this)
        return NotificationCompat.Builder(this, TtsMediaNotification.CHANNEL_ID)
            .setSmallIcon(applicationInfo.icon)
            .setContentTitle("Text to speech")
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .build()
    }

    companion object {
        private const val TAG = "TtsPlaybackService"
        internal const val NOTIFICATION_ID = 1001
        internal const val ACTION_PLAY = "com.lnreader.TTS_PLAY"
        internal const val ACTION_PAUSE = "com.lnreader.TTS_PAUSE"
        internal const val ACTION_STOP = "com.lnreader.TTS_STOP"
        internal const val ACTION_PREVIOUS = "com.lnreader.TTS_PREVIOUS"
        internal const val ACTION_NEXT = "com.lnreader.TTS_NEXT"

        /**
         * True while the service is created and foreground in this
         * process. The service runs in the app process, so this only goes
         * stale if the process itself dies — in which case it resets too.
         */
        @Volatile
        private var foregroundStarted = false

        fun start(context: Context) {
            if (foregroundStarted) {
                // Already foreground: another startForegroundService()
                // would only hand the system a fresh deadline to miss.
                return
            }
            try {
                ContextCompat.startForegroundService(
                    context,
                    Intent(context, TtsPlaybackService::class.java),
                )
            } catch (error: Throwable) {
                // Android 12+ refuses foreground-service starts from the
                // background (e.g. a queue loaded while the reader is not
                // in front). Playback itself runs in-process and is not
                // affected; play() retries the start, and a successful
                // start must never be able to crash the app.
                Log.w(TAG, "Foreground service start deferred", error)
            }
        }

        fun stop(context: Context) {
            foregroundStarted = false
            try {
                context.stopService(Intent(context, TtsPlaybackService::class.java))
            } catch (error: Throwable) {
                Log.w(TAG, "Foreground service stop failed", error)
            }
        }

    }
}
