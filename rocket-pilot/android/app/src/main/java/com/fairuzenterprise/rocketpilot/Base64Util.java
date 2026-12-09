// Rocket Pilot · © 2026 Fairuz Enterprise
// Base64 kecil untuk jabat tangan WebSocket (java.util.Base64 baru ada di Android 8).
package com.fairuzenterprise.rocketpilot;

final class Base64Util {
    private static final char[] A = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".toCharArray();

    private Base64Util() {}

    static String encode(byte[] d) {
        StringBuilder b = new StringBuilder((d.length + 2) / 3 * 4);
        for (int i = 0; i < d.length; i += 3) {
            int n = (d[i] & 0xff) << 16 | (i + 1 < d.length ? (d[i + 1] & 0xff) << 8 : 0) | (i + 2 < d.length ? d[i + 2] & 0xff : 0);
            b.append(A[n >> 18 & 63]).append(A[n >> 12 & 63]);
            b.append(i + 1 < d.length ? A[n >> 6 & 63] : '=');
            b.append(i + 2 < d.length ? A[n & 63] : '=');
        }
        return b.toString();
    }
}
