import { beforeEach, describe, expect, it, vi } from "vitest";
import { createBackendMock } from "./helpers/backendMock.js";

let backendMockInstance = createBackendMock({});
vi.mock("../src/lib/backend.js", () => ({
  get backend() {
    return backendMockInstance;
  }
}));

const { CHAT_RETENTION_DAYS, purgeOldChatHistory } = await import("../src/services/conversations/chatRetentionScheduler.js");

describe("retención de chats", () => {
  beforeEach(() => {
    backendMockInstance = createBackendMock({}, { purge_old_chat_history: { data: [{ deleted_messages: 3, deleted_conversations: 1 }], error: null } });
  });

  it("pide a la base borrar los chats de más de un año", async () => {
    await purgeOldChatHistory();
    expect(CHAT_RETENTION_DAYS).toBe(365);
    expect(backendMockInstance.database.rpc).toHaveBeenCalledWith("purge_old_chat_history", { p_retention_days: 365 });
  });

  it("falla a la vista para que la tarea programada lo registre", async () => {
    backendMockInstance = createBackendMock({}, { purge_old_chat_history: { data: null, error: { message: "FORBIDDEN" } } });
    await expect(purgeOldChatHistory()).rejects.toMatchObject({ message: "FORBIDDEN" });
  });
});
