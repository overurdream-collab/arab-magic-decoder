package com.qitaa.smsgateway.gateway

import org.json.JSONObject
import java.net.URL
import java.time.Instant
import javax.net.ssl.HttpsURLConnection

/** All message content is transient. Never log response bodies, headers or exceptions. */
class GatewayMessage(val id: String, val claimToken: String, val expiresAt: Long, val phone: String, val body: String) {
    override fun toString() = "GatewayMessage([transient])"
}
class GatewayAck(val id: String, val claimToken: String, val status: String, val failureCode: String?, val recordedAt: Long)

class GatewayClient(private val config: GatewayConfig) {
    private fun post(path: String, json: JSONObject): Pair<Int,String> {
        val connection = URL(config.baseUrl + path).openConnection() as HttpsURLConnection
        try {
            connection.requestMethod = "POST"
            connection.connectTimeout = 15000
            connection.readTimeout = 15000
            connection.instanceFollowRedirects = false
            connection.setRequestProperty("Authorization", "Bearer ${config.token}")
            connection.setRequestProperty("X-Gateway-Device", config.deviceId)
            connection.setRequestProperty("Content-Type", "application/json")
            connection.setRequestProperty("Cache-Control", "no-store")
            connection.doOutput = true
            connection.outputStream.use { it.write(json.toString().toByteArray(Charsets.UTF_8)) }
            val status = connection.responseCode
            val body = if (status == 200) connection.inputStream.bufferedReader().use { reader ->
                val buffer = CharArray(16385)
                var length = 0
                while (length < buffer.size) {
                    val count = reader.read(buffer, length, buffer.size-length)
                    if (count < 0) break
                    length += count
                }
                require(length < buffer.size)
                String(buffer,0,length)
            } else ""
            return Pair(status, body)
        } finally { connection.disconnect() }
    }
    fun poll(): GatewayMessage? {
        val (status, body) = post("/api/gateway/poll", JSONObject())
        if (status == 204) return null
        check(status == 200)
        val json = JSONObject(body)
        return GatewayMessage(json.getString("id"),json.getString("claim_token"),
            Instant.parse(json.getString("expires_at")).toEpochMilli(),json.getString("phone"),json.getString("message"))
    }
    fun acknowledge(ack: GatewayAck): Boolean {
        val json = JSONObject().put("id",ack.id).put("claim_token",ack.claimToken).put("status",ack.status)
        ack.failureCode?.let { json.put("failure_code",it) }
        return post("/api/gateway/ack",json).first == 200
    }
}
