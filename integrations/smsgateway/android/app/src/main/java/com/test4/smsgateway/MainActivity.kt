package com.qitaa.smsgateway

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.qitaa.smsgateway.gateway.GatewayConfigStore
import com.qitaa.smsgateway.gateway.GatewayService
import com.qitaa.smsgateway.platform.telephony.AndroidSimManager
import com.qitaa.smsgateway.platform.telephony.SimAvailability
import kotlinx.coroutines.delay

class MainActivity : ComponentActivity() {
    private var pendingStart = false
    private val permissions = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { granted ->
        val shouldStart = pendingStart
        pendingStart = false
        if(shouldStart && ContextCompat.checkSelfPermission(this,Manifest.permission.SEND_SMS)==PackageManager.PERMISSION_GRANTED &&
            ContextCompat.checkSelfPermission(this,Manifest.permission.READ_PHONE_STATE)==PackageManager.PERMISSION_GRANTED) startGateway()
    }
    private fun startGateway() { ContextCompat.startForegroundService(this,Intent(this,GatewayService::class.java)) }
    private fun requestStart() {
        val needed = mutableListOf(Manifest.permission.SEND_SMS,Manifest.permission.READ_PHONE_STATE)
        if(Build.VERSION.SDK_INT>=33) needed.add(Manifest.permission.POST_NOTIFICATIONS)
        if(needed.all { ContextCompat.checkSelfPermission(this,it)==PackageManager.PERMISSION_GRANTED }) startGateway()
        else { pendingStart = true; permissions.launch(needed.toTypedArray()) }
    }
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            var url by remember { mutableStateOf("") }; var device by remember { mutableStateOf("") }; var token by remember { mutableStateOf("") }
            var message by remember { mutableStateOf("") }; var subscriptions by remember { mutableStateOf<SimAvailability>(SimAvailability.PermissionRequired) }
            var selected by remember { mutableStateOf(-1) }; var status by remember { mutableStateOf("متوقفة") }
            var submitted by remember { mutableStateOf(0) }; var failed by remember { mutableStateOf(0) }; var unknown by remember { mutableStateOf(0) }
            val metadata = remember { getSharedPreferences("gateway_metadata",MODE_PRIVATE) }
            LaunchedEffect(Unit) {
                try { GatewayConfigStore(this@MainActivity).load()?.let { url=it.baseUrl;device=it.deviceId;selected=it.subscriptionId } } catch (_: Exception) { message="تعذر قراءة إعدادات الجهاز" }
                while(true) {
                    status=if(GatewayService.running) metadata.getString("status","يبدأ الاتصال")!! else "متوقفة"
                    submitted=metadata.getInt("submitted",0);failed=metadata.getInt("failed",0);unknown=metadata.getInt("delivery_unknown",0)
                    subscriptions=AndroidSimManager(this@MainActivity).getAvailableSims()
                    delay(1000)
                }
            }
            MaterialTheme {
                Surface(Modifier.fillMaxSize()) {
                    Column(Modifier.padding(20.dp).verticalScroll(rememberScrollState()),verticalArrangement=Arrangement.spacedBy(12.dp)) {
                        Text("بوابة قِطَع SMS",style=MaterialTheme.typography.headlineSmall)
                        Text(status)
                        Text("مقبولة لدى Android: $submitted · فشل: $failed · غير مؤكدة: $unknown")
                        Text("قبول Android لا يثبت وصول الرسالة إلى المستلم.",style=MaterialTheme.typography.bodySmall)
                        OutlinedTextField(url,{url=it},label={Text("عنوان خادم قِطَع HTTPS")},singleLine=true,modifier=Modifier.fillMaxWidth())
                        OutlinedTextField(device,{device=it},label={Text("معرف جهاز البوابة")},singleLine=true,modifier=Modifier.fillMaxWidth())
                        OutlinedTextField(token,{token=it},label={Text("رمز الجهاز — يحفظ مشفراً")},visualTransformation=PasswordVisualTransformation(),singleLine=true,modifier=Modifier.fillMaxWidth())
                        val available = subscriptions as? SimAvailability.Available
                        if(available == null) Text("امنح إذن قراءة الشريحة قبل اختيارها.")
                        available?.subscriptions?.forEach { sim ->
                            Row { RadioButton(selected==sim.subscriptionId,{selected=sim.subscriptionId});Text("SIM ${sim.slotIndex+1}: ${sim.displayName}${if(sim.isReady) " — جاهزة" else " — غير جاهزة"}") }
                        }
                        Button(onClick={
                            try { GatewayConfigStore(this@MainActivity).save(url,device,token,selected);token="";message="تم حفظ الإعدادات. أوقف الخدمة ثم شغّلها لاستخدام الإعداد الجديد." }
                            catch (_: Exception) { message="تحقق من HTTPS ومعرف الجهاز والرمز والشريحة المختارة." }
                        },modifier=Modifier.fillMaxWidth()){Text("حفظ إعدادات البوابة")}
                        Button(onClick={
                            val needed = arrayOf(Manifest.permission.READ_PHONE_STATE,Manifest.permission.SEND_SMS)
                            pendingStart = false
                            permissions.launch(needed)
                        },modifier=Modifier.fillMaxWidth()){Text("منح إذن الشريحة والرسائل")}
                        Button(onClick={
                            try { if(GatewayConfigStore(this@MainActivity).load()==null) message="احفظ إعدادات البوابة أولاً" else requestStart() }
                            catch (_: Exception) { message="تعذر بدء البوابة. تحقق من الإعدادات والأذونات." }
                        },modifier=Modifier.fillMaxWidth()){Text("تشغيل البوابة")}
                        OutlinedButton(onClick={stopService(Intent(this@MainActivity,GatewayService::class.java))},modifier=Modifier.fillMaxWidth()){Text("إيقاف البوابة")}
                        Text(message)
                        Text("تشغيل يدوي فقط. بعد إعادة تشغيل الهاتف افتح التطبيق وشغّل البوابة. لا يُحفظ رقم المستلم أو رمز التحقق أو نص الرسالة على الهاتف.",style=MaterialTheme.typography.bodySmall)
                    }
                }
            }
        }
    }
}
