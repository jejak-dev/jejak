/**
 * `Bun.serve` hanya menerima satu handler `websocket`: pembagi ini memilih
 * terminal, Android, atau input browser dari `ws.data`.
 */

import type { ServerWebSocket } from "bun";
import type { AndroidSocketData, androidWebsocket } from "./android/android-ws";
import type { BrowserSocketData, browserInputWebsocket } from "./browser/browser-input-ws";
import type { TerminalSocketData, terminalWebsocket } from "./terminal/terminal-ws";

export type SocketData = TerminalSocketData | AndroidSocketData | BrowserSocketData;

function isAndroid(ws: ServerWebSocket<SocketData>): ws is ServerWebSocket<AndroidSocketData> {
  return (ws.data as Partial<AndroidSocketData>).kind === "android";
}

function isBrowser(ws: ServerWebSocket<SocketData>): ws is ServerWebSocket<BrowserSocketData> {
  return (ws.data as Partial<BrowserSocketData>).kind === "browser";
}

export function muxWebsocket(
  terminal: ReturnType<typeof terminalWebsocket>,
  android: ReturnType<typeof androidWebsocket>,
  browser: ReturnType<typeof browserInputWebsocket>,
) {
  return {
    idleTimeout: terminal.idleTimeout,
    sendPings: terminal.sendPings,
    // Video sudah terkompresi; deflate hanya menambah jeda.
    perMessageDeflate: false,
    open(ws: ServerWebSocket<SocketData>): void {
      if (isAndroid(ws)) android.open(ws);
      else if (isBrowser(ws)) browser.open(ws);
      else terminal.open(ws as ServerWebSocket<TerminalSocketData>);
    },
    message(ws: ServerWebSocket<SocketData>, message: string | Buffer): void {
      if (isAndroid(ws)) android.message(ws, message);
      else if (isBrowser(ws)) browser.message(ws, message);
      else terminal.message(ws as ServerWebSocket<TerminalSocketData>, message);
    },
    close(ws: ServerWebSocket<SocketData>): void {
      if (isAndroid(ws)) android.close(ws);
      else if (isBrowser(ws)) browser.close(ws);
      else terminal.close(ws as ServerWebSocket<TerminalSocketData>);
    },
    drain(ws: ServerWebSocket<SocketData>): void {
      if (isAndroid(ws)) android.drain(ws);
      // Balasan input kecil; soket browser tak perlu penahan aliran.
      else if (!isBrowser(ws)) terminal.drain();
    },
  };
}
