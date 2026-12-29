package ir.jarvis.assistant.core

import android.app.admin.DeviceAdminReceiver
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context

/** Device-admin receiver; enables «گوشی رو قفل کن» without accessibility and dpm.reboot for device owners. */
class JarvisDeviceAdminReceiver : DeviceAdminReceiver() {
    companion object {
        fun component(ctx: Context) = ComponentName(ctx.applicationContext, JarvisDeviceAdminReceiver::class.java)
        fun isActive(ctx: Context): Boolean {
            val dpm = ctx.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager ?: return false
            return try { dpm.isAdminActive(component(ctx)) } catch (t: Throwable) { false }
        }
        fun isDeviceOwner(ctx: Context): Boolean {
            val dpm = ctx.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager ?: return false
            return try { dpm.isDeviceOwnerApp(ctx.packageName) } catch (t: Throwable) { false }
        }
    }
}
