import { describe, expect, it } from "vitest";
import { generateRoomCode, signSessionToken, verifySessionToken } from "../lib/auth";

describe("Auth & Session Tokens", () => {
  const secret = "test-secret-key-at-least-16-chars";

  it("signs and verifies valid session tokens", async () => {
    const token = await signSessionToken(
      {
        userId: "usr_1",
        playerId: "ply_1",
        roomId: "rm_1",
        roomCode: "ABC123",
        role: "admin",
        displayName: "Host",
      },
      secret
    );

    const verified = await verifySessionToken(token, secret);
    expect(verified).not.toBeNull();
    expect(verified?.role).toBe("admin");
    expect(verified?.roomCode).toBe("ABC123");
  });

  it("rejects tampered or expired tokens", async () => {
    const token = await signSessionToken(
      {
        userId: "usr_1",
        playerId: "ply_1",
        roomId: "rm_1",
        roomCode: "ABC123",
        role: "player",
        displayName: "Alice",
      },
      secret
    );

    const tampered = `${token.slice(0, -2)}xx`;
    expect(await verifySessionToken(tampered, secret)).toBeNull();
    expect(await verifySessionToken(token, "wrong-secret-key-123456")).toBeNull();

    const expired = await signSessionToken(
      {
        userId: "usr_1",
        playerId: "ply_1",
        roomId: "rm_1",
        roomCode: "ABC123",
        role: "player",
        displayName: "Alice",
      },
      secret,
      -10
    );
    expect(await verifySessionToken(expired, secret)).toBeNull();
  });

  it("generates 6-character ambiguity-free room codes", () => {
    for (let i = 0; i < 50; i++) {
      const code = generateRoomCode(6);
      expect(code).toMatch(/^[A-Z2-9]{6}$/);
    }
  });
});
