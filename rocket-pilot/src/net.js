// LAN networking (GDD §6). A small relay server on the local network forwards messages;
// the HOST player's game instance is the match authority. Offline play uses the same
// host/client code through in-memory links.

export class Relay {
  constructor(url) { this.url = url; this.ws = null; this.handlers = {}; this.open = false; this.rtt = 0; }
  on(t, fn) { this.handlers[t] = fn; return this; }
  connect(timeoutMs = 4000) {
    return new Promise((resolve, reject) => {
      let done = false;
      try { this.ws = new WebSocket(this.url); } catch (e) { reject(e); return; }
      const to = setTimeout(() => { if (!done) { done = true; try { this.ws.close(); } catch (e) {} reject(new Error('timeout')); } }, timeoutMs);
      this.ws.onopen = () => { if (done) return; done = true; clearTimeout(to); this.open = true; resolve(this); this.pingTimer = setInterval(() => this.send({ t: 'ping', ts: performance.now() }), 2000); };
      this.ws.onerror = () => { if (!done) { done = true; clearTimeout(to); reject(new Error('connect failed')); } };
      this.ws.onclose = () => { this.open = false; clearInterval(this.pingTimer); this.handlers.close?.(); };
      this.ws.onmessage = ev => {
        let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
        if (m.t === 'pong') { this.rtt = performance.now() - m.ts; return; }
        this.handlers[m.t]?.(m);
      };
    });
  }
  send(o) { if (this.open && this.ws.readyState === 1) this.ws.send(JSON.stringify(o)); }
  request(o, replyTypes, timeoutMs = 4000) {
    return new Promise((resolve, reject) => {
      const prev = {};
      const finish = (fn, v) => { clearTimeout(to); for (const t of replyTypes) this.handlers[t] = prev[t]; fn(v); };
      for (const t of replyTypes) { prev[t] = this.handlers[t]; this.handlers[t] = m => finish(m.t === 'error' ? reject : resolve, m.t === 'error' ? new Error(m.msg) : m); }
      const to = setTimeout(() => finish(reject, new Error('timeout')), timeoutMs);
      this.send(o);
    });
  }
  close() { this.handlers.close = null; try { this.ws?.close(); } catch (e) {} this.open = false; clearInterval(this.pingTimer); }
}

// "192.168.1.20", "http://192.168.1.20:8080/", " 192.168.1.20:8080 " -> "192.168.1.20:8080" (or null)
export function normServer(addr) {
  let a = String(addr || '').trim().replace(/^[a-z]+:\/\//i, '').replace(/\/.*$/, '');
  if (!/^[a-z0-9.\-]+(:\d{1,5})?$/i.test(a)) return null;
  if (!a.includes(':')) a += location.protocol === 'https:' ? ':8443' : ':8080';
  return a;
}
// base URL for the server's /api: same page when hostPort is null
export function serverBase(hostPort) {
  if (!hostPort) return '';
  return (location.protocol === 'https:' ? 'https://' : 'http://') + hostPort + '/';
}

export function relayUrlFor(hostPort) {
  const secure = location.protocol === 'https:';
  if (!hostPort) return (secure ? 'wss://' : 'ws://') + location.host + '/ws';
  const hp = normServer(hostPort) || hostPort;
  return (secure ? 'wss://' : 'ws://') + hp + '/ws';
}

// Host side link: delivers host messages to the local client (in-memory) and remote peers (relay).
export class HostLink {
  constructor(relay, localId) { this.relay = relay; this.localId = localId; this.localQ = []; }
  send(to, d) {
    if (to === '*') { if (this.localId != null) this.localQ.push(d); this.relay?.send({ t: 'b', d }); }
    else if (to === this.localId) this.localQ.push(d);
    else this.relay?.send({ t: 'b', to, d });
  }
  sendRemote(d) { this.relay?.send({ t: 'b', d }); }
  sendExcept(ex, d) {
    if (this.localId != null && ex !== this.localId) this.localQ.push(d);
    this.relay?.send({ t: 'b', ex, d });
  }
}

// Client side link: messages to the host (local object or via relay).
export class ClientLink {
  constructor(relay, host, localId) { this.relay = relay; this.host = host; this.localId = localId; this.inbox = []; }
  sendHost(d) {
    if (this.host) this.host.inbox.push([this.localId, d]);
    else this.relay?.send({ t: 'h', d });
  }
}
