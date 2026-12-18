import { describe, expect, test } from "bun:test";
import { createServer, type AddressInfo } from "node:net";
import { endpointOf, tcpProbe, unreachableEndpoint } from "../src/server/narator/reachability";

describe("endpointOf", () => {
  test("port eksplisit dan bawaan per protokol", () => {
    expect(endpointOf("http://127.0.0.1:8095")).toEqual({ host: "127.0.0.1", port: 8095 });
    expect(endpointOf("https://api.minimax.io/anthropic")).toEqual({ host: "api.minimax.io", port: 443 });
    expect(endpointOf("http://localhost")).toEqual({ host: "localhost", port: 80 });
    expect(endpointOf("http://[::1]:11434")).toEqual({ host: "::1", port: 11434 });
  });

  test("URL tak valid atau protokol lain diabaikan", () => {
    expect(endpointOf("bukan url")).toBeUndefined();
    expect(endpointOf("ftp://contoh.test")).toBeUndefined();
  });
});

describe("unreachableEndpoint", () => {
  test("tanpa base URL tidak memanggil probe", async () => {
    let dipanggil = false;
    const probe = async (): Promise<boolean> => {
      dipanggil = true;
      return false;
    };
    expect(await unreachableEndpoint(undefined, probe)).toBeUndefined();
    expect(await unreachableEndpoint("  ", probe)).toBeUndefined();
    expect(dipanggil).toBe(false);
  });

  test("mengembalikan host:port bila gagal, IPv6 berkurung", async () => {
    const gagal = async (): Promise<boolean> => false;
    expect(await unreachableEndpoint("http://127.0.0.1:8095", gagal)).toBe("127.0.0.1:8095");
    expect(await unreachableEndpoint("http://[::1]:9", gagal)).toBe("[::1]:9");
    expect(await unreachableEndpoint("http://127.0.0.1:8095", async () => true)).toBeUndefined();
  });
});

describe("tcpProbe", () => {
  test("tersambung ke port yang mendengarkan, gagal setelah port ditutup", async () => {
    const server = createServer((socket) => socket.end());
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    expect(await tcpProbe("127.0.0.1", port, 1_000)).toBe(true);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    expect(await tcpProbe("127.0.0.1", port, 1_000)).toBe(false);
  });
});
