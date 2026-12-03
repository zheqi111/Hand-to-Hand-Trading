// The OPRA WebSocket uses MessagePack for both client and server messages.
export async function connectQuotes(id,onQuote,onDisconnect,dependencies={}) {
  const contracts=Array.isArray(id)?id:[id];
  const env = dependencies.env ?? process.env;
  const now = dependencies.now ?? Date.now;
  const [{default:Socket},codec] = dependencies.modules ?? await Promise.all([import('ws'),import('@msgpack/msgpack')]);
  const socket = new Socket('wss://stream.data.alpaca.markets/v1beta1/opra',{
    headers:{'Content-Type':'application/msgpack'},handshakeTimeout:8000,maxPayload:2*1024*1024
  });
  let closed = false;
  const close = () => { if (!closed) { closed = true; clearTimeout(authTimer); socket.terminate(); } };
  const fail = () => { if (!closed) { close(); onDisconnect(); } };
  const authTimer = setTimeout(fail,12000);
  authTimer.unref?.();
  const send = msg=>socket.send(codec.encode(msg));
  socket.on('open',()=>{if (!closed) send({action:'auth',key:env.APCA_API_KEY_ID,secret:env.APCA_API_SECRET_KEY});});
  socket.on('error',fail);
  socket.on('close',fail);
  socket.on('message',data=>{
    if (closed) return;
    try {
      for (const msg of codec.decode(data)) {
        if (msg.T === 'error') {fail();return;}
        if (msg.T === 'success' && msg.msg === 'authenticated') {
          send({action:'subscribe',quotes:contracts});
        } else if (msg.T === 'subscription' && contracts.every(contract=>msg.quotes?.includes(contract))) {
          clearTimeout(authTimer);
        } else if (msg.T === 'q' && contracts.includes(msg.S) && msg.bp>0 && msg.ap>=msg.bp) {
          const time = msg.t instanceof Date ? msg.t.toISOString() : msg.t;
          const at = now(), age = at-Date.parse(time);
          if (age>=0 && age<60000) onQuote({id:msg.S,time,bid:msg.bp,ask:msg.ap,at:new Date(at).toISOString()});
        }
      }
    } catch {fail();}
  });
  return close;
}
