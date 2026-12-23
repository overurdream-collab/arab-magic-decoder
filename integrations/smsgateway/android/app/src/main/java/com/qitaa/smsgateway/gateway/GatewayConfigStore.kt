package com.qitaa.smsgateway.gateway

import android.content.Context
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import java.net.URI

class GatewayConfig(val baseUrl: String, val deviceId: String, val token: String, val subscriptionId: Int) {
    override fun toString() = "GatewayConfig([redacted])"
}

class GatewayConfigStore(context: Context) {
    private val key = MasterKey.Builder(context).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build()
    private val prefs = EncryptedSharedPreferences.create(context, "qitaa_gateway_secure", key,
        EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
        EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM)

    fun save(baseUrl: String, deviceId: String, token: String, subscriptionId: Int) {
        val uri = URI(baseUrl.trim())
        require(uri.scheme == "https" && !uri.host.isNullOrBlank() && uri.userInfo == null &&
            uri.query == null && uri.fragment == null && (uri.path.isNullOrEmpty() || uri.path == "/"))
        require(deviceId.matches(Regex("^[A-Za-z0-9_-]{1,100}$")) && token.length >= 32 && subscriptionId >= 0)
        check(prefs.edit().putString("url", baseUrl.trim().trimEnd('/')).putString("device", deviceId)
            .putString("token", token).putInt("subscription", subscriptionId).commit())
    }
    fun load(): GatewayConfig? {
        val url = prefs.getString("url", null) ?: return null
        val id = prefs.getString("device", null) ?: return null
        val token = prefs.getString("token", null) ?: return null
        return GatewayConfig(url,id,token,prefs.getInt("subscription", -1))
    }
}
