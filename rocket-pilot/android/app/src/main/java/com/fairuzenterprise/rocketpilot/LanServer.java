// Rocket Pilot · © 2026 Fairuz Enterprise
// Server multiplayer di dalam APK: HP host menjalankan server ini, HP teman tersambung lewat Wi-Fi
// atau hotspot yang sama. Protokolnya sama dengan server/server.js (versi komputer):
//   - HTTP  /api/ping, /api/rooms, dan halaman game (teman tanpa APK bisa buka lewat Chrome)
//   - WebSocket /ws: room dengan kode 4 huruf; server hanya meneruskan pesan, game di HP host yang mengatur match
//   - UDP 47777: setiap server mengumumkan room-nya, jadi HP lain bisa menemukan room tanpa mengetik alamat
// Hanya memakai Java standar + org.json (sudah ada di Android), tanpa library tambahan.
package com.fairuzenterprise.rocketpilot;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.Charset;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public class LanServer {
    public interface Page { byte[] html(); }

    public static final int DISCOVERY_PORT = 47777;
    private static final Charset UTF8 = Charset.forName("UTF-8");
    private static final String GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
    private static final String CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    private static final int MAX_ROOM = 20;
    private static final long IDLE_MS = 20000;

    private final Page page;
    private final Object lock = new Object();
    private final Map<String, Room> rooms = new LinkedHashMap<String, Room>();
    private final List<Conn> conns = new ArrayList<Conn>();
    private final Map<String, Peer> peers = new HashMap<String, Peer>();
    private final SecureRandom rnd = new SecureRandom();
    private int nextId = 1;
    private int port = 0;
    private volatile ServerSocket server;
    private volatile DatagramSocket udp;
    private volatile boolean running;

    public LanServer(Page page) { this.page = page; }

    // ------------------------------------------------------------ public API
    /** Starts the HTTP/WebSocket server (no-op if already running). */
    public synchronized void startServer(int wantPort) throws IOException {
        startDiscovery();
        if (server != null) return;
        ServerSocket ss = new ServerSocket();
        ss.setReuseAddress(true);
        ss.bind(new InetSocketAddress(wantPort));
        server = ss; port = ss.getLocalPort(); running = true;
        thread("rp-accept", new Runnable() { public void run() { acceptLoop(); } });
        thread("rp-reaper", new Runnable() { public void run() { reapLoop(); } });
    }

    /** Stops the server; discovery keeps listening so rooms of other phones still show up. */
    public synchronized void stopServer() {
        running = false;
        ServerSocket ss = server; server = null;
        if (ss != null) try { ss.close(); } catch (IOException e) { /* closing */ }
        List<Conn> all;
        synchronized (lock) { all = new ArrayList<Conn>(conns); conns.clear(); rooms.clear(); }
        for (Conn c : all) c.kill();
    }

    public boolean serving() { return server != null; }
    public int port() { return port; }

    /** UDP listener + announcer (idempotent). */
    public synchronized void startDiscovery() {
        if (udp != null) return;
        try {
            DatagramSocket s = new DatagramSocket(null);
            s.setReuseAddress(true);
            s.setBroadcast(true);
            s.bind(new InetSocketAddress(DISCOVERY_PORT));
            udp = s;
        } catch (IOException e) { return; }
        thread("rp-udp-rx", new Runnable() { public void run() { udpReceive(); } });
        thread("rp-udp-tx", new Runnable() { public void run() { udpAnnounce(); } });
    }

    public synchronized void shutdown() {
        stopServer();
        DatagramSocket s = udp; udp = null;
        if (s != null) s.close();
    }

    /** Rooms for the game inside the APK: own rooms via 127.0.0.1, other servers via their LAN address. */
    public String roomsJson() {
        JSONArray out = new JSONArray();
        try {
            synchronized (lock) {
                for (Room r : rooms.values()) out.put(r.info().put("server", "127.0.0.1:" + port));
                long now = System.currentTimeMillis();
                for (Map.Entry<String, Peer> e : peers.entrySet()) {
                    if (now - e.getValue().at > 7000) continue;
                    JSONArray pr = e.getValue().rooms;
                    for (int i = 0; i < pr.length(); i++) {
                        JSONObject r = pr.optJSONObject(i);
                        if (r != null) out.put(new JSONObject(r.toString()).put("server", e.getKey() + ":" + e.getValue().port));
                    }
                }
            }
        } catch (Exception e) { /* ignore broken announcements */ }
        return out.toString();
    }

    /** IPv4 addresses of this device that friends can reach (Wi-Fi, hotspot). */
    public static List<String> lanIPs() {
        List<String> out = new ArrayList<String>();
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                String n = ni.getName().toLowerCase();
                if (n.startsWith("rmnet") || n.startsWith("ccmni") || n.startsWith("dummy") || n.startsWith("tun") || n.startsWith("docker")) continue;
                for (InterfaceAddress a : ni.getInterfaceAddresses()) {
                    InetAddress ia = a.getAddress();
                    if (ia instanceof Inet4Address && !ia.isLoopbackAddress() && !ia.isLinkLocalAddress()) out.add(ia.getHostAddress());
                }
            }
        } catch (Exception e) { /* no network */ }
        Collections.sort(out, new java.util.Comparator<String>() {
            public int compare(String a, String b) { return rank(a) - rank(b); }
            int rank(String ip) { return ip.startsWith("192.168.") ? 0 : ip.startsWith("10.") ? 1 : ip.startsWith("172.") ? 2 : 3; }
        });
        return out;
    }

    // ------------------------------------------------------------ rooms
    private class Room {
        String code, name; Conn host;
        final Map<String, Conn> members = new LinkedHashMap<String, Conn>();
        JSONObject meta = new JSONObject();
        JSONObject info() throws Exception {
            JSONObject o = new JSONObject();
            o.put("code", code); o.put("name", name);
            o.put("mode", meta.optString("mode", "ffa"));
            o.put("phase", meta.optString("phase", "lobby"));
            o.put("players", meta.has("players") ? meta.optInt("players") : 1 + members.size());
            o.put("max", meta.optInt("max", MAX_ROOM));
            return o;
        }
    }

    private String newCode() {
        String c;
        do {
            StringBuilder b = new StringBuilder();
            for (int i = 0; i < 4; i++) b.append(CODE_CHARS.charAt(rnd.nextInt(CODE_CHARS.length())));
            c = b.toString();
        } while (rooms.containsKey(c));
        return c;
    }

    private static String q(String s) { return JSONObject.quote(s); }

    private void onMessage(Conn me, String raw) {
        me.last = System.currentTimeMillis();
        JSONObject m;
        try { m = new JSONObject(raw); } catch (Exception e) { return; }
        String t = m.optString("t");
        try {
            synchronized (lock) {
                Room r = me.room;
                if ("ping".equals(t)) { me.send("{\"t\":\"pong\",\"ts\":" + m.opt("ts") + "}"); return; }
                if ("list".equals(t)) {
                    JSONArray a = new JSONArray(); for (Room x : rooms.values()) a.put(x.info());
                    me.send(new JSONObject().put("t", "rooms").put("rooms", a).toString()); return;
                }
                if ("create".equals(t)) {
                    if (r != null) { me.send("{\"t\":\"error\",\"msg\":\"already in a room\"}"); return; }
                    Room room = new Room();
                    room.code = newCode();
                    String nm = m.optString("name", "Room"); room.name = nm.length() > 32 ? nm.substring(0, 32) : nm;
                    room.host = me;
                    JSONObject inf = m.optJSONObject("info"); if (inf != null) room.meta = inf;
                    room.meta.put("phase", "lobby");
                    rooms.put(room.code, room); me.room = room; me.host = true;
                    me.send("{\"t\":\"created\",\"code\":" + q(room.code) + ",\"id\":" + q(me.id) + "}");
                    return;
                }
                if ("join".equals(t)) {
                    Room room = rooms.get(m.optString("code").toUpperCase());
                    if (room == null) { me.send("{\"t\":\"error\",\"msg\":\"room not found\"}"); return; }
                    if (!"lobby".equals(room.meta.optString("phase", "lobby"))) { me.send("{\"t\":\"error\",\"msg\":\"match already in progress\"}"); return; }
                    if (room.members.size() + 1 >= room.meta.optInt("max", MAX_ROOM)) { me.send("{\"t\":\"error\",\"msg\":\"room is full\"}"); return; }
                    String nm = m.optString("name", ""); me.name = nm.length() > 16 ? nm.substring(0, 16) : nm;
                    me.room = room; room.members.put(me.id, me);
                    room.host.send("{\"t\":\"join\",\"id\":" + q(me.id) + ",\"name\":" + q(me.name) + "}");
                    me.send("{\"t\":\"joined\",\"code\":" + q(room.code) + ",\"id\":" + q(me.id) + ",\"mode\":" + q(room.meta.optString("mode", "ffa")) + ",\"host\":" + q(room.host.id) + "}");
                    return;
                }
                if ("info".equals(t)) {
                    JSONObject inf = m.optJSONObject("info");
                    if (r != null && me.host && inf != null) for (Iterator<String> it = inf.keys(); it.hasNext(); ) { String k = it.next(); r.meta.put(k, inf.get(k)); }
                    return;
                }
                // relay: the original message is forwarded with t/from appended (later keys win in JSON.parse)
                String body = raw.trim();
                if (!body.endsWith("}")) return;
                body = body.substring(0, body.length() - 1);
                if ("h".equals(t)) {
                    if (r != null && !me.host) r.host.send(body + ",\"from\":" + q(me.id) + ",\"t\":\"p\"}");
                    return;
                }
                if ("b".equals(t)) {
                    if (r == null || !me.host) return;
                    String out = body + ",\"t\":\"m\"}";
                    String to = m.optString("to", null), ex = m.optString("ex", null);
                    if (to != null) { Conn c = r.members.get(to); if (c != null) c.send(out); return; }
                    for (Conn c : r.members.values()) if (!c.id.equals(ex)) c.send(out);
                }
            }
        } catch (Exception e) { /* bad message */ }
    }

    private void onClose(Conn me) {
        synchronized (lock) {
            conns.remove(me);
            Room r = me.room;
            if (r == null) return;
            me.room = null;
            if (me.host) {
                for (Conn c : r.members.values()) { c.send("{\"t\":\"hostleft\"}"); c.room = null; }
                rooms.remove(r.code);
            } else {
                r.members.remove(me.id);
                r.host.send("{\"t\":\"leave\",\"id\":" + q(me.id) + "}");
            }
        }
    }

    // ------------------------------------------------------------ HTTP + WebSocket
    private void acceptLoop() {
        while (running) {
            final Socket s;
            try { s = server.accept(); } catch (Exception e) { if (!running) return; continue; }
            thread("rp-conn", new Runnable() { public void run() { handle(s); } });
        }
    }

    private void reapLoop() {
        while (running) {
            try { Thread.sleep(4000); } catch (InterruptedException e) { return; }
            long now = System.currentTimeMillis();
            List<Conn> dead = new ArrayList<Conn>();
            synchronized (lock) { for (Conn c : conns) if (now - c.last > IDLE_MS) dead.add(c); }
            for (Conn c : dead) c.kill();
        }
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        int ch;
        while ((ch = in.read()) != -1) {
            if (ch == '\n') break;
            if (ch != '\r') b.write(ch);
            if (b.size() > 8192) throw new IOException("line too long");
        }
        if (ch == -1 && b.size() == 0) return null;
        return new String(b.toByteArray(), UTF8);
    }

    private void handle(Socket s) {
        try {
            s.setTcpNoDelay(true);
            s.setSoTimeout(30000);
            InputStream in = new BufferedInputStream(s.getInputStream());
            OutputStream out = s.getOutputStream();
            String reqLine = readLine(in);
            if (reqLine == null) { s.close(); return; }
            Map<String, String> h = new HashMap<String, String>();
            String line;
            while ((line = readLine(in)) != null && line.length() > 0) {
                int i = line.indexOf(':');
                if (i > 0) h.put(line.substring(0, i).trim().toLowerCase(), line.substring(i + 1).trim());
            }
            String[] parts = reqLine.split(" ");
            String path = parts.length > 1 ? parts[1] : "/";
            int qi = path.indexOf('?'); String bare = qi >= 0 ? path.substring(0, qi) : path;
            if ("/ws".equals(bare) && h.containsKey("sec-websocket-key")) { websocket(s, in, out, h.get("sec-websocket-key")); return; }
            if (bare.startsWith("/api/ping")) {
                List<String> ips = lanIPs();
                respond(out, 200, "application/json", new JSONObject().put("app", "rocket-pilot").put("addr", (ips.isEmpty() ? "127.0.0.1" : ips.get(0)) + ":" + port).toString().getBytes(UTF8));
            } else if (bare.startsWith("/api/rooms")) {
                JSONArray a = new JSONArray();
                synchronized (lock) { for (Room r : rooms.values()) a.put(r.info()); }
                respond(out, 200, "application/json", new JSONObject().put("rooms", a).toString().getBytes(UTF8));
            } else if ("/".equals(bare) || "/index.html".equals(bare)) {
                respond(out, 200, "text/html; charset=utf-8", page.html());
            } else {
                respond(out, 404, "text/plain", "not found".getBytes(UTF8));
            }
            s.close();
        } catch (Exception e) {
            try { s.close(); } catch (IOException er) { /* closed */ }
        }
    }

    private static void respond(OutputStream out, int code, String type, byte[] body) throws IOException {
        String head = "HTTP/1.1 " + code + (code == 200 ? " OK" : " Not Found") + "\r\nContent-Type: " + type
                + "\r\nContent-Length: " + body.length + "\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n";
        out.write(head.getBytes(UTF8));
        out.write(body);
        out.flush();
    }

    private void websocket(Socket s, InputStream in, OutputStream out, String key) throws Exception {
        MessageDigest sha1 = MessageDigest.getInstance("SHA-1");
        String accept = Base64Util.encode(sha1.digest((key + GUID).getBytes(UTF8)));
        out.write(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n\r\n").getBytes(UTF8));
        out.flush();
        s.setSoTimeout(0);
        Conn me;
        synchronized (lock) { me = new Conn("c" + (nextId++), s, out); conns.add(me); }
        ByteArrayOutputStream frag = new ByteArrayOutputStream();
        try {
            while (true) {
                int b0 = in.read(), b1 = in.read();
                if (b0 < 0 || b1 < 0) break;
                boolean fin = (b0 & 0x80) != 0, masked = (b1 & 0x80) != 0;
                int op = b0 & 0x0f;
                long len = b1 & 0x7f;
                if (len == 126) len = (in.read() << 8) | in.read();
                else if (len == 127) { len = 0; for (int i = 0; i < 8; i++) len = (len << 8) | in.read(); }
                if (len < 0 || len > 4 * 1024 * 1024) break;
                byte[] mask = new byte[4];
                if (masked) readFully(in, mask);
                byte[] data = new byte[(int) len];
                readFully(in, data);
                if (masked) for (int i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
                if (op == 8) { me.raw(8, new byte[0]); break; }
                if (op == 9) { me.raw(10, data); continue; }
                if (op == 10) continue;
                if (op == 0 || op == 1 || op == 2) {
                    frag.write(data);
                    if (fin) { String msg = new String(frag.toByteArray(), UTF8); frag.reset(); onMessage(me, msg); }
                }
            }
        } catch (Exception e) { /* connection dropped */ }
        me.kill();
    }

    private static void readFully(InputStream in, byte[] b) throws IOException {
        int off = 0;
        while (off < b.length) { int n = in.read(b, off, b.length - off); if (n < 0) throw new IOException("eof"); off += n; }
    }

    private class Conn {
        final String id; final Socket sock; final OutputStream out;
        Room room; boolean host; String name = ""; volatile long last = System.currentTimeMillis();
        private boolean dead;
        Conn(String id, Socket sock, OutputStream out) { this.id = id; this.sock = sock; this.out = out; }
        void send(String text) { raw(1, text.getBytes(UTF8)); }
        synchronized void raw(int op, byte[] data) {
            if (dead) return;
            try {
                int len = data.length;
                byte[] head;
                if (len < 126) head = new byte[] { (byte) (0x80 | op), (byte) len };
                else if (len < 65536) head = new byte[] { (byte) (0x80 | op), 126, (byte) (len >> 8), (byte) len };
                else {
                    head = new byte[10]; head[0] = (byte) (0x80 | op); head[1] = 127;
                    for (int i = 0; i < 8; i++) head[9 - i] = (byte) (((long) len) >> (8 * i));
                }
                out.write(head); out.write(data); out.flush();
            } catch (IOException e) { killAsync(); }
        }
        void killAsync() { thread("rp-kill", new Runnable() { public void run() { kill(); } }); }
        void kill() {
            synchronized (this) { if (dead) return; dead = true; }
            try { sock.close(); } catch (IOException e) { /* closed */ }
            onClose(this);
        }
    }

    // ------------------------------------------------------------ discovery
    private static class Peer { int port; JSONArray rooms; long at; }

    private void udpReceive() {
        byte[] buf = new byte[65536];
        DatagramSocket s;
        while ((s = udp) != null) {
            try {
                DatagramPacket p = new DatagramPacket(buf, buf.length);
                s.receive(p);
                String ip = p.getAddress().getHostAddress();
                if (lanIPs().contains(ip) || ip.startsWith("127.")) continue;
                JSONObject m = new JSONObject(new String(p.getData(), 0, p.getLength(), UTF8));
                if (!"rocket-pilot".equals(m.optString("app"))) continue;
                Peer peer = new Peer();
                peer.port = m.optInt("port", 8080);
                peer.rooms = m.optJSONArray("rooms") != null ? m.optJSONArray("rooms") : new JSONArray();
                peer.at = System.currentTimeMillis();
                synchronized (lock) { peers.put(ip, peer); }
            } catch (Exception e) {
                if (udp == null) return;
            }
        }
    }

    private void udpAnnounce() {
        DatagramSocket s;
        while ((s = udp) != null) {
            try { Thread.sleep(2000); } catch (InterruptedException e) { return; }
            if (server == null) continue;
            try {
                JSONArray a = new JSONArray();
                synchronized (lock) { for (Room r : rooms.values()) a.put(r.info()); }
                byte[] msg = new JSONObject().put("app", "rocket-pilot").put("port", port).put("https", JSONObject.NULL).put("rooms", a).toString().getBytes(UTF8);
                List<InetAddress> targets = new ArrayList<InetAddress>();
                targets.add(InetAddress.getByName("255.255.255.255"));
                for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                    if (!ni.isUp() || ni.isLoopback()) continue;
                    for (InterfaceAddress ia : ni.getInterfaceAddresses()) if (ia.getBroadcast() != null) targets.add(ia.getBroadcast());
                }
                for (InetAddress t : targets) {
                    try { s.send(new DatagramPacket(msg, msg.length, t, DISCOVERY_PORT)); } catch (IOException e) { /* that network refused */ }
                }
            } catch (Exception e) { /* try again next tick */ }
        }
    }

    private static void thread(String name, Runnable r) {
        Thread t = new Thread(r, name);
        t.setDaemon(true);
        t.start();
    }
}
