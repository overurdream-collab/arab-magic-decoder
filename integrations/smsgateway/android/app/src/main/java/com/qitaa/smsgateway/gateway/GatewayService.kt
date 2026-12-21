package com.qitaa.smsgateway.gateway

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.qitaa.smsgateway.MainActivity
import com.qitaa.smsgateway.platform.telephony.AndroidSimManager
import com.qitaa.smsgateway.platform.telephony.AndroidSmsSender
import com.qitaa.smsgateway.platform.telephony.SimAvailability
import com.qitaa.smsgateway.platform.telephony.SmsDispatchResult
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

/** User-started foreground gateway. No OTP, destination or message is persisted. */
class GatewayService : Service() {
    companion object { @Volatile var running = false; private set }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var started = false
    private val metadata by lazy { getSharedPreferences("gateway_metadata", MODE_PRIVATE) }
    override fun onBind(intent: Intent?): IBinder? = null
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == "STOP") { stopSelf(); return START_NOT_STICKY }
        if (started) return START_NOT_STICKY
        val config = try { GatewayConfigStore(this).load() } catch (_: Exception) { null }
        if (config == null) { stopSelf(); return START_NOT_STICKY }
        started = true
        running = true
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel("gateway", "بوابة قِطَع", NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(this,0,Intent(this,MainActivity::class.java),PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val stop = PendingIntent.getService(this,1,Intent(this,GatewayService::class.java).setAction("STOP"),PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val notification = NotificationCompat.Builder(this,"gateway").setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle("بوابة قِطَع تعمل").setContentText("إرسال رموز التحقق من الخادم المصرح به")
            .setContentIntent(open).setOngoing(true).addAction(0,"إيقاف",stop).build()
        ServiceCompat.startForeground(this,1,notification,if(Build.VERSION.SDK_INT>=34) ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE else 0)
        metadata.edit().putBoolean("running",true).apply()
        scope.launch {
            val client = GatewayClient(config)
            val sender = AndroidSmsSender(this@GatewayService)
            val sims = AndroidSimManager(this@GatewayService)
            while (isActive) {
                try {
                    val pending = loadAck()
                    if (pending != null) {
                        if (System.currentTimeMillis()-pending.recordedAt>600000) {
                            complete("delivery_unknown")
                            status("انتهت مهلة تأكيد نتيجة سابقة؛ لا إعادة إرسال")
                        } else if (client.acknowledge(pending)) { complete(pending.status); status("تم تأكيد النتيجة للخادم") }
                        else status("بانتظار تأكيد نتيجة سابقة")
                    } else {
                        val permission = ContextCompat.checkSelfPermission(this@GatewayService,Manifest.permission.SEND_SMS)==PackageManager.PERMISSION_GRANTED
                        val availability = sims.getAvailableSims()
                        val ready = availability is SimAvailability.Available && availability.subscriptions.any { it.subscriptionId==config.subscriptionId && it.isReady }
                        if (!permission || !ready) status("إذن الرسائل أو الشريحة المحددة غير جاهز")
                        else {
                            val message = client.poll()
                            if (message == null) status("متصل؛ لا رسائل معلقة")
                            else {
                                // Persist only an opaque dispatch marker BEFORE invoking telephony.
                                // Recovery acknowledges UNKNOWN and never resends the old message.
                                val marker = GatewayAck(message.id,message.claimToken,"delivery_unknown","dispatch_unknown",System.currentTimeMillis())
                                if (saveAck(marker)) {
                                    val outcome = if(message.expiresAt<=System.currentTimeMillis()) GatewayAck(message.id,message.claimToken,"failed","expired",marker.recordedAt)
                                    else when(sender.send(config.subscriptionId,message.phone,message.body)) {
                                        SmsDispatchResult.SubmittedToAndroid -> GatewayAck(message.id,message.claimToken,"submitted",null,marker.recordedAt)
                                        SmsDispatchResult.PermissionRequired -> GatewayAck(message.id,message.claimToken,"failed","permission_required",marker.recordedAt)
                                        SmsDispatchResult.TelephonyUnavailable -> GatewayAck(message.id,message.claimToken,"failed","sim_unavailable",marker.recordedAt)
                                        SmsDispatchResult.InvalidDestination, SmsDispatchResult.InvalidMessage, SmsDispatchResult.InvalidRequest -> GatewayAck(message.id,message.claimToken,"failed","invalid_request",marker.recordedAt)
                                        SmsDispatchResult.DispatchFailed -> marker
                                    }
                                    saveAck(outcome)
                                }
                                status("بانتظار تأكيد نتيجة الإرسال؛ لا إعادة إرسال تلقائية")
                            }
                        }
                    }
                } catch (_: Exception) { status("تعذر الاتصال؛ ستتم محاولة الاتصال دون تكرار إرسال سابق") }
                delay(10000)
            }
        }
        return START_NOT_STICKY
    }
    private fun status(value: String) { metadata.edit().putString("status",value).apply() }
    private fun saveAck(ack: GatewayAck): Boolean = metadata.edit().putString("job",ack.id).putString("claim",ack.claimToken)
        .putString("outcome",ack.status).putString("failure",ack.failureCode).putLong("recorded",ack.recordedAt).commit()
    private fun loadAck(): GatewayAck? {
        val id = metadata.getString("job",null) ?: return null
        val claim = metadata.getString("claim",null) ?: return null
        return GatewayAck(id,claim,metadata.getString("outcome","delivery_unknown")!!,metadata.getString("failure",null),metadata.getLong("recorded",0))
    }
    private fun complete(outcome: String) {
        metadata.edit().remove("job").remove("claim").remove("outcome").remove("failure").remove("recorded")
            .putInt(outcome,metadata.getInt(outcome,0)+1).commit()
    }
    override fun onDestroy() { running=false; scope.cancel(); metadata.edit().putBoolean("running",false).apply(); super.onDestroy() }
}
