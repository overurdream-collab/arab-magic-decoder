# Qitaa Android SMS Gateway

Project-local adaptation of the owner's SMSGateway scaffold. See [integration and
runtime instructions](../README.md). Application ID `com.qitaa.smsgateway`; no TEST4
core or original repository files are modified.

Build: JDK 17, Android SDK 35, Gradle 8.9:

    gradle --no-daemon assembleDebug testDebugUnitTest

The Qitaa repository's Android workflow builds the APK. Runtime requires an explicitly
configured and active device, HTTPS server, matching device credentials, SIM and SMS
permissions, and a user-started foreground service. No automatic sending after reboot.
