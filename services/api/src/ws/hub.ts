export interface WsSession {
  userId: string;
  deviceId: string;
  tokenHash: Uint8Array;
  via: 'bearer' | 'cookie';
}

export interface WsConnection {
  session: WsSession;
  close(code: number, reason: string): void;
  send(data: string): void;
}

export interface WsHub {
  size(): number;
  closeAll(code: number, reason: string): void;
  sendToUser(userId: string, frame: unknown): void;
}

export type LiveWsHub = WsHub & { add(ws: WsConnection): void; remove(ws: WsConnection): void };

export function createWsHub(): LiveWsHub {
  const connections = new Set<WsConnection>();
  return {
    add(ws) {
      connections.add(ws);
    },
    remove(ws) {
      connections.delete(ws);
    },
    size() {
      return connections.size;
    },
    closeAll(code, reason) {
      for (const ws of [...connections]) {
        ws.close(code, reason);
      }
    },
    sendToUser(userId, frame) {
      const data = JSON.stringify(frame);
      for (const ws of connections) {
        if (ws.session.userId === userId) ws.send(data);
      }
    },
  };
}
